import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const incidentSchema = z.object({
  key: z.string(),
  firstSeen: z.number(),
  lastSeen: z.number(),
  resolvedAt: z.number().nullable(),
  generation: z.number(),
  leaseUntil: z.number(),
  failures: z.number(),
  nextAttempt: z.number(),
  notification: z.enum(["pending", "delivered", "circuit-open"]),
  notifiedAt: z.number().nullable(),
  observations: z.number(),
});
export type Incident = z.infer<typeof incidentSchema>;
/** Separate SQLite database. BEGIN IMMEDIATE fences multiple supervisor processes. */
export class WatchdogStore {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS watchdog_incidents (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
  }
  list(): Incident[] {
    return this.db
      .prepare("SELECT value FROM watchdog_incidents ORDER BY key")
      .all()
      .map((row) => incidentSchema.parse(JSON.parse(String(row.value))));
  }
  private change<T>(
    key: string,
    update: (current: Incident | undefined) => { value?: Incident; result: T },
  ): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT value FROM watchdog_incidents WHERE key=?")
        .get(key);
      const current = row
        ? incidentSchema.parse(JSON.parse(String(row.value)))
        : undefined;
      const { value, result } = update(current);
      if (value) {
        this.db
          .prepare("INSERT OR REPLACE INTO watchdog_incidents VALUES (?,?)")
          .run(key, JSON.stringify(value));
      }
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  observe(key: string, now: number): Incident {
    return this.change(key, (current) => {
      const value: Incident =
        current && current.resolvedAt === null
          ? {
              ...current,
              lastSeen: now,
              observations: current.observations + 1,
            }
          : {
              key,
              firstSeen: now,
              lastSeen: now,
              resolvedAt: null,
              generation: (current?.generation ?? 0) + 1,
              leaseUntil: 0,
              failures: 0,
              nextAttempt: now,
              notification: "pending",
              notifiedAt: null,
              observations: 1,
            };
      return { value, result: value };
    });
  }
  resolve(key: string, now: number): void {
    this.change(key, (current) => ({
      value:
        current && current.resolvedAt === null
          ? {
              ...current,
              resolvedAt: now,
              generation: current.generation + 1,
              leaseUntil: 0,
            }
          : current,
      result: undefined,
    }));
  }
  claim(key: string, now: number, leaseMs: number): Incident | undefined {
    return this.change(key, (current) => {
      if (
        !current ||
        current.resolvedAt !== null ||
        current.notification !== "pending" ||
        current.nextAttempt > now ||
        current.leaseUntil > now
      ) {
        return { result: undefined };
      }
      const value = {
        ...current,
        generation: current.generation + 1,
        leaseUntil: now + leaseMs,
      };
      return { value, result: value };
    });
  }
  finish(
    key: string,
    generation: number,
    now: number,
    delivered: boolean,
  ): boolean {
    return this.change(key, (current) => {
      if (
        !current ||
        current.generation !== generation ||
        current.leaseUntil <= now ||
        current.resolvedAt !== null
      ) {
        return { result: false };
      }
      const failures = delivered ? current.failures : current.failures + 1;
      const notification = failures >= 6 ? "circuit-open" : "pending";
      const value: Incident = {
        ...current,
        failures,
        leaseUntil: 0,
        notification: delivered ? "delivered" : notification,
        notifiedAt: delivered ? now : null,
        nextAttempt: now + Math.min(300_000, 1000 * 2 ** failures),
      };
      return { value, result: true };
    });
  }
}
