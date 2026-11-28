import { expect, it } from "vitest";
import { catchUpSlot, nextSlot } from "./index.ts";

const minute = 60_000;
const t0 = Date.UTC(2026, 9, 26, 12, 0);

it("interval slots are anchored at the last change and fire only the latest after downtime", () => {
  const schedule = { every: 15 };
  expect(catchUpSlot(schedule, t0, t0 + 14 * minute)).toBeUndefined();
  expect(catchUpSlot(schedule, t0, t0 + 15 * minute)).toBe(t0 + 15 * minute);
  expect(catchUpSlot(schedule, t0, t0 + 3 * 60 * minute + 7 * minute)).toBe(
    t0 + 180 * minute,
  );
  expect(nextSlot(schedule, t0, t0 + 20 * minute)).toBe(t0 + 30 * minute);
});

it("daily slots use wall-clock time in the zone, after the given instant only", () => {
  const schedule = { at: "08:00", timeZone: "Europe/Berlin" };
  const slot = Date.UTC(2026, 9, 26, 7, 0);
  expect(catchUpSlot(schedule, t0 - 86_400_000, t0)).toBe(slot);
  expect(catchUpSlot(schedule, slot, t0)).toBeUndefined();
  expect(nextSlot(schedule, slot, t0)).toBe(slot + 86_400_000);
});

it("daily slots stay at local time; a skipped time fires after the jump, a repeated one at its first occurrence", () => {
  const schedule = { at: "08:00", timeZone: "Europe/Berlin" };
  expect(catchUpSlot(schedule, 0, Date.UTC(2026, 9, 24, 12, 0))).toBe(
    Date.UTC(2026, 9, 24, 6, 0),
  );
  expect(catchUpSlot(schedule, 0, Date.UTC(2026, 9, 25, 12, 0))).toBe(
    Date.UTC(2026, 9, 25, 7, 0),
  );
  expect(
    catchUpSlot(
      { at: "02:30", timeZone: "Europe/Berlin" },
      Date.UTC(2026, 2, 28, 12, 0),
      Date.UTC(2026, 2, 29, 12, 0),
    ),
  ).toBe(Date.UTC(2026, 2, 29, 1, 30));
  expect(
    catchUpSlot(
      { at: "02:30", timeZone: "Europe/Berlin" },
      Date.UTC(2026, 9, 24, 12, 0),
      Date.UTC(2026, 9, 25, 12, 0),
    ),
  ).toBe(Date.UTC(2026, 9, 25, 0, 30));
});

it("daily slots skip days that are not selected", () => {
  const schedule = { at: "08:00", timeZone: "UTC", days: [6, 7] };
  expect(catchUpSlot(schedule, 0, t0)).toBe(Date.UTC(2026, 9, 25, 8, 0));
  expect(nextSlot(schedule, 0, t0)).toBe(Date.UTC(2026, 9, 31, 8, 0));
});
