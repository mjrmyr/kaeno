import json, sys
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

zone = ZoneInfo(sys.argv[1])
first, last, minutes = date.fromisoformat(sys.argv[2]), date.fromisoformat(sys.argv[3]), int(sys.argv[4])
busy = []
for event in json.load(sys.stdin):
    if not event["busy"]:
        continue
    if event["allDay"]:
        start = datetime.combine(date.fromisoformat(event["start"]), time(), zone)
        end = datetime.combine(date.fromisoformat(event["end"]), time(), zone)
    else:
        start, end = datetime.fromisoformat(event["start"]), datetime.fromisoformat(event["end"])
    busy.append((start, end))
busy.sort()
day = first
while day <= last:
    if day.weekday() < 5:
        cursor, close = datetime.combine(day, time(9), zone), datetime.combine(day, time(18), zone)
        for start, end in busy:
            if end <= cursor or start >= close:
                continue
            if start - cursor >= timedelta(minutes=minutes):
                print(cursor.isoformat(), start.isoformat())
            cursor = max(cursor, end)
        if close - cursor >= timedelta(minutes=minutes):
            print(cursor.isoformat(), close.isoformat())
    day += timedelta(days=1)
