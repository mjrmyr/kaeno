import ICAL from "ical.js";
import { formatInstant, isTimeZone, pad, zonedInstant } from "./time.ts";

type Component = InstanceType<typeof ICAL.Component>;
type Time = InstanceType<typeof ICAL.Time>;

const MAX_OCCURRENCE_STEPS = 20_000;
const MAX_TEXT = 2_000;

export interface Source {
  calendar: string;
  calendarId: string;
}

export interface Occurrence extends Source {
  uid: string;
  recurrenceId: string | null;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  busy: boolean;
  status: string | null;
  location: string | null;
  organizer: string | null;
  attendees: { email: string; status: string | null }[];
  notes: string | null;
  startMs: number;
  endMs: number;
}

export interface Reminder extends Source {
  uid: string;
  title: string;
  due: string | null;
  start: string | null;
  completed: boolean;
  completedAt: string | null;
  priority: "high" | "medium" | "low" | null;
  notes: string | null;
  parent: string | null;
  recurring: boolean;
}

function components(data: string, name: string): Component[] {
  const calendar = new ICAL.Component(ICAL.parse(data));
  for (const zone of calendar.getAllSubcomponents("vtimezone")) {
    ICAL.TimezoneService.register(zone);
  }
  return calendar.getAllSubcomponents(name);
}

function zoneHint(component: Component, property: string, fallback: string) {
  const tzid = component.getFirstProperty(property)?.getParameter("tzid");
  return typeof tzid === "string" && isTimeZone(tzid) ? tzid : fallback;
}

function isFloating(time: Time): boolean {
  return (
    !time.zone ||
    time.zone === ICAL.Timezone.localTimezone ||
    time.zone.tzid === "floating"
  );
}

function instant(time: Time, timeZone: string): Date {
  if (time.isDate || isFloating(time)) {
    return zonedInstant(
      {
        year: time.year,
        month: time.month,
        day: time.day,
        hour: time.isDate ? 0 : time.hour,
        minute: time.isDate ? 0 : time.minute,
        second: time.isDate ? 0 : time.second,
      },
      timeZone,
    );
  }
  return new Date(time.toUnixTime() * 1000);
}

function dateOnly(time: Time): string {
  return `${time.year}-${pad(time.month)}-${pad(time.day)}`;
}

function display(time: Time, timeZone: string, hint: string): string {
  return time.isDate
    ? dateOnly(time)
    : formatInstant(instant(time, hint), timeZone);
}

function clip(value: unknown): string | null {
  return typeof value === "string" && value.length
    ? value.slice(0, MAX_TEXT)
    : null;
}

function mail(value: unknown): string {
  return String(value).replace(/^mailto:/i, "");
}

function occurrence(
  source: Source,
  item: InstanceType<typeof ICAL.Event>,
  start: Time,
  end: Time,
  recurrenceId: Time | null,
  timeZone: string,
): Occurrence {
  const component = item.component;
  const hint = zoneHint(component, "dtstart", timeZone);
  const startMs = instant(start, hint).getTime();
  const endMs = instant(end, zoneHint(component, "dtend", hint)).getTime();
  const status = clip(component.getFirstPropertyValue("status"));
  const transparent =
    String(component.getFirstPropertyValue("transp") ?? "").toUpperCase() ===
    "TRANSPARENT";
  return {
    ...source,
    uid: item.uid,
    recurrenceId: recurrenceId?.toString() ?? null,
    title: item.summary ?? "",
    start: display(start, timeZone, hint),
    end: display(end, timeZone, hint),
    allDay: start.isDate,
    busy: !transparent && status?.toUpperCase() !== "CANCELLED",
    status,
    location: clip(item.location),
    organizer: component.getFirstPropertyValue("organizer")
      ? mail(component.getFirstPropertyValue("organizer"))
      : null,
    attendees: component
      .getAllProperties("attendee")
      .slice(0, 50)
      .map((attendee) => {
        const status = attendee.getParameter("partstat");
        return {
          email: mail(attendee.getFirstValue()),
          status: typeof status === "string" ? status : null,
        };
      }),
    notes: clip(item.description),
    startMs,
    endMs,
  };
}

export function expandEvents(
  source: Source,
  data: string,
  range: { start: Date; end: Date },
  timeZone: string,
): Occurrence[] {
  const byUid = new Map<
    string,
    { master?: Component; exceptions: Component[] }
  >();
  for (const component of components(data, "vevent")) {
    const uid = String(component.getFirstPropertyValue("uid") ?? "");
    const entry = byUid.get(uid) ?? { exceptions: [] };
    if (component.hasProperty("recurrence-id")) {
      entry.exceptions.push(component);
    } else {
      entry.master = component;
    }
    byUid.set(uid, entry);
  }
  const from = range.start.getTime();
  const until = range.end.getTime();
  function overlaps(item: Occurrence): boolean {
    return item.startMs < until && (item.endMs > from || item.startMs >= from);
  }
  const found: Occurrence[] = [];
  for (const { master, exceptions } of byUid.values()) {
    if (!master) {
      for (const exception of exceptions) {
        const event = new ICAL.Event(exception);
        const item = occurrence(
          source,
          event,
          event.startDate,
          event.endDate,
          event.recurrenceId,
          timeZone,
        );
        if (overlaps(item)) {
          found.push(item);
        }
      }
      continue;
    }
    const event = new ICAL.Event(master);
    for (const exception of exceptions) {
      event.relateException(exception);
    }
    if (!event.isRecurring()) {
      const item = occurrence(
        source,
        event,
        event.startDate,
        event.endDate,
        null,
        timeZone,
      );
      if (overlaps(item)) {
        found.push(item);
      }
      continue;
    }
    const iterator = event.iterator();
    for (let step = 0; step < MAX_OCCURRENCE_STEPS; step++) {
      const next = iterator.next();
      if (!next) {
        break;
      }
      const details = event.getOccurrenceDetails(next);
      const item = occurrence(
        source,
        details.item,
        details.startDate,
        details.endDate,
        details.recurrenceId,
        timeZone,
      );
      if (
        instant(next, zoneHint(master, "dtstart", timeZone)).getTime() >=
          until &&
        item.startMs >= until
      ) {
        break;
      }
      if (overlaps(item)) {
        found.push(item);
      }
    }
  }
  return found;
}

function priority(value: unknown): Reminder["priority"] {
  const level = Number(value ?? 0);
  if (level >= 1 && level <= 4) {
    return "high";
  }
  if (level === 5) {
    return "medium";
  }
  if (level >= 6 && level <= 9) {
    return "low";
  }
  return null;
}

export function parseReminders(
  source: Source,
  data: string,
  timeZone: string,
): Reminder[] {
  return components(data, "vtodo").map((todo) => {
    const due = todo.getFirstPropertyValue("due");
    const start = todo.getFirstPropertyValue("dtstart");
    const completedAt = todo.getFirstPropertyValue("completed");
    const status = String(todo.getFirstPropertyValue("status") ?? "");
    const related = todo.getFirstPropertyValue("related-to");
    function at(value: unknown, property: string): string | null {
      return value instanceof ICAL.Time
        ? display(value, timeZone, zoneHint(todo, property, timeZone))
        : null;
    }
    return {
      ...source,
      uid: String(todo.getFirstPropertyValue("uid") ?? ""),
      title: String(todo.getFirstPropertyValue("summary") ?? ""),
      due: at(due, "due"),
      start: at(start, "dtstart"),
      completed: status.toUpperCase() === "COMPLETED" || completedAt !== null,
      completedAt: at(completedAt, "completed"),
      priority: priority(todo.getFirstPropertyValue("priority")),
      notes: clip(todo.getFirstPropertyValue("description")),
      parent: related ? String(related) : null,
      recurring: todo.hasProperty("rrule"),
    };
  });
}
