import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const weekday = z.number().int().min(1).max(7);

export const scheduleSchema = z.union([
  z.object({ every: z.number().int().min(1).max(10_080) }).strict(),
  z
    .object({
      at: time,
      timeZone: z.string().refine(isTimeZone, "Unknown IANA time zone"),
      days: z.array(weekday).min(1).max(7).optional(),
    })
    .strict(),
]);
export type Schedule = z.infer<typeof scheduleSchema>;

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function wallClock(
  instant: number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(instant);
  function field(type: string): number {
    return Number(parts.find((part) => part.type === type)?.value);
  }
  return {
    year: field("year"),
    month: field("month"),
    day: field("day"),
    hour: field("hour"),
    minute: field("minute"),
  };
}

function offsetAt(instant: number, timeZone: string): number {
  const wall = wallClock(instant, timeZone);
  const asUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
  );
  return asUtc - Math.floor(instant / 60_000) * 60_000;
}

function firstInstantOf(
  date: { year: number; month: number; day: number },
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const wall = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  const candidates = [
    wall - offsetAt(wall - 43_200_000, timeZone),
    wall - offsetAt(wall + 43_200_000, timeZone),
  ];
  const exact = candidates.filter((instant) => {
    const shown = wallClock(instant, timeZone);
    return shown.hour === hour && shown.minute === minute;
  });
  return exact.length > 0 ? Math.min(...exact) : Math.max(...candidates);
}

export function catchUpSlot(
  schedule: Schedule,
  after: number,
  now: number,
): number | undefined {
  if ("every" in schedule) {
    const period = schedule.every * 60_000;
    const slot = after + Math.floor((now - after) / period) * period;
    return slot > after ? slot : undefined;
  }
  const [hour, minute] = schedule.at.split(":").map(Number);
  const today = wallClock(now, schedule.timeZone);
  for (let back = 0; back <= 7; back++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day));
    date.setUTCDate(date.getUTCDate() - back);
    const isoDay = ((date.getUTCDay() + 6) % 7) + 1;
    if (schedule.days && !schedule.days.includes(isoDay)) {
      continue;
    }
    const slot = firstInstantOf(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
      },
      hour,
      minute,
      schedule.timeZone,
    );
    if (slot <= now) {
      return slot > after ? slot : undefined;
    }
  }
  return undefined;
}

export function nextSlot(
  schedule: Schedule,
  anchor: number,
  now: number,
): number | undefined {
  if ("every" in schedule) {
    const period = schedule.every * 60_000;
    return anchor + (Math.floor((now - anchor) / period) + 1) * period;
  }
  for (let ahead = 1; ahead <= 8; ahead++) {
    const slot = catchUpSlot(schedule, now, now + ahead * 86_400_000);
    if (slot !== undefined) {
      return slot;
    }
  }
  return undefined;
}
