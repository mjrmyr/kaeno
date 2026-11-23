import json, re, sys, xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

zone = ZoneInfo(sys.argv[1])
me = [address.lower() for address in sys.argv[2:]]
ns = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav"}

def parse(value, params):
    if params.get("VALUE") == "DATE" or len(value) == 8:
        return date(int(value[:4]), int(value[4:6]), int(value[6:8]))
    moment = datetime.strptime(value.rstrip("Z"), "%Y%m%dT%H%M%S")
    if value.endswith("Z"):
        return moment.replace(tzinfo=timezone.utc).astimezone(zone)
    return moment.replace(tzinfo=ZoneInfo(params["TZID"]) if "TZID" in params else zone).astimezone(zone)

def unescape(value):
    return value and re.sub(r"\\(.)", lambda m: "\n" if m[1] in "nN" else m[1], value)

def duration(value):
    parts = dict((unit, int(n)) for n, unit in re.findall(r"(\d+)([WDHMS])", value))
    return timedelta(weeks=parts.get("W", 0), days=parts.get("D", 0), hours=parts.get("H", 0), minutes=parts.get("M", 0), seconds=parts.get("S", 0))

events = []
for response in ET.parse(sys.stdin).getroot().findall("d:response", ns):
    data = response.find(".//c:calendar-data", ns)
    if data is None or not data.text:
        continue
    text = re.sub(r"\r?\n[ \t]", "", data.text)
    for block in re.findall(r"BEGIN:VEVENT\r?\n(.*?)END:VEVENT", text, re.S):
        props = {}
        for line in block.splitlines():
            match = re.match(r'([A-Za-z-]+)((?:;[^:;=]+=(?:"[^"]*"|[^:;]*))*):(.*)', line)
            if match:
                params = dict(re.findall(r';([^=;]+)=("[^"]*"|[^;]*)', match[2]))
                props.setdefault(match[1].upper(), []).append(({k.upper(): v.strip('"') for k, v in params.items()}, match[3]))
        first = lambda name: props.get(name, [({}, None)])[0]
        start = parse(first("DTSTART")[1], first("DTSTART")[0])
        if first("DTEND")[1]:
            end = parse(first("DTEND")[1], first("DTEND")[0])
        else:
            end = start + (duration(first("DURATION")[1]) if first("DURATION")[1] else timedelta(days=1) if type(start) is date else timedelta())
        declined = any(p.get("PARTSTAT") == "DECLINED" and v.lower().removeprefix("mailto:") in me for p, v in props.get("ATTENDEE", []))
        events.append({
            "calendar": response.findtext("d:href", namespaces=ns).rsplit("/", 1)[0] + "/",
            "uid": first("UID")[1],
            "title": unescape(first("SUMMARY")[1]),
            "start": start.isoformat(),
            "end": end.isoformat(),
            "allDay": type(start) is date,
            "location": unescape(first("LOCATION")[1]),
            "unexpanded": "RRULE" in props,
            "busy": first("TRANSP")[1] != "TRANSPARENT" and first("STATUS")[1] != "CANCELLED" and not declined,
        })
json.dump(sorted(events, key=lambda event: event["start"]), sys.stdout, indent=1)
