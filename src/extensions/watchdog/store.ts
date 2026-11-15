import {
  actionSchema,
  type PendingNudge,
  type NudgeReceipt,
} from "./actions.ts";
import type { DatabaseSync } from "node:sqlite";
import {
  windowSchema,
  assessmentSchema,
  type EvidenceWindow,
  type Assessment,
} from "./assessment.ts";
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
  assessment: assessmentSchema.optional(),
});
const sessionSchema = z.object({
  key: z.string(),
  generation: z.number(),
  leaseUntil: z.number(),
  nextAttempt: z.number(),
  windows: z.array(windowSchema).max(2),
  assessment: assessmentSchema.nullable(),
  budgetReserved: z.boolean(),
});
export type AssessmentSession = z.infer<typeof sessionSchema>;
export type Incident = z.infer<typeof incidentSchema>;
/** Separate SQLite database. BEGIN IMMEDIATE fences multiple supervisor processes. */
export class WatchdogStore {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS watchdog_incidents (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS watchdog_scan (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL) STRICT; INSERT OR IGNORE INTO watchdog_scan VALUES(1,0); CREATE INDEX IF NOT EXISTS watchdog_notification_due ON watchdog_incidents(json_extract(value,'$.resolvedAt'),json_extract(value,'$.notification'),json_extract(value,'$.nextAttempt'),json_extract(value,'$.leaseUntil'))",
    );
  }
  scanCursor(): number {
    return Number(
      this.db.prepare("SELECT cursor FROM watchdog_scan WHERE id=1").get()
        ?.cursor ?? 0,
    );
  }
  advanceScanCursor(previous: number, next: number | null): void {
    this.db
      .prepare("UPDATE watchdog_scan SET cursor=? WHERE id=1 AND cursor=?")
      .run(next ?? 0, previous);
  }
  /** Historical/resolved/delivered records must not starve newer pending notices. */
  pendingNotifications(now: number, limit = 10): Incident[] {
    return this.db
      .prepare(
        "SELECT value FROM watchdog_incidents WHERE json_extract(value,'$.resolvedAt') IS NULL AND json_extract(value,'$.notification')='pending' AND json_extract(value,'$.nextAttempt')<=? AND json_extract(value,'$.leaseUntil')<=? ORDER BY json_extract(value,'$.nextAttempt'),key LIMIT ?",
      )
      .all(now, now, limit)
      .map((row) => incidentSchema.parse(JSON.parse(String(row.value))));
  }
  resolvePriorProgress(
    ticket: string,
    assignment: number | null,
    now: number,
  ): void {
    if (!/^k[0-9]+$/.test(ticket)) {
      throw new Error("Invalid progress target");
    }
    const rows = this.db
      .prepare(
        "SELECT key FROM watchdog_incidents WHERE key LIKE ? AND key<>? AND json_extract(value,'$.resolvedAt') IS NULL LIMIT 10",
      )
      .all(
        `progress:${ticket}:%`,
        `progress:${ticket}:${assignment ?? "idle"}`,
      );
    for (const row of rows) {
      this.resolve(String(row.key), now);
    }
  }
  assessmentDue(key: string, now: number): boolean {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS watchdog_assessments (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    const row = this.db
      .prepare("SELECT value FROM watchdog_assessments WHERE key=?")
      .get(key);
    const session = row && sessionSchema.parse(JSON.parse(String(row.value)));
    return (
      !session || (session.nextAttempt <= now && session.leaseUntil <= now)
    );
  }
  beginAssessment(
    window: EvidenceWindow,
    now: number,
    leaseMs: number,
    callsPerHour: number,
  ): AssessmentSession | undefined {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS watchdog_assessments (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS watchdog_budget (hour INTEGER PRIMARY KEY, calls INTEGER NOT NULL) STRICT; CREATE INDEX IF NOT EXISTS watchdog_assessment_lease ON watchdog_assessments(json_extract(value,'$.leaseUntil'))",
      );
      const key = `${window.ticket}:${window.assignment}`;
      const row = this.db
        .prepare("SELECT value FROM watchdog_assessments WHERE key=?")
        .get(key);
      const previous =
        row && sessionSchema.parse(JSON.parse(String(row.value)));
      const held = this.db
        .prepare(
          "SELECT 1 FROM watchdog_assessments WHERE json_extract(value,'$.leaseUntil')>? LIMIT 1",
        )
        .get(now);
      if (held || (previous && previous.nextAttempt > now)) {
        this.db.exec("COMMIT");
        return undefined;
      }
      const windows = [
        ...(previous?.windows ?? []).filter(
          (previousWindow) => previousWindow.observedAt < window.observedAt,
        ),
        window,
      ].slice(-2);
      const hour = Math.floor(now / 3_600_000);
      const calls = Number(
        this.db
          .prepare("SELECT calls FROM watchdog_budget WHERE hour=?")
          .get(hour)?.calls ?? 0,
      );
      // Reserve BEFORE network. Failed/timed-out calls still consume budget, including after crash.
      const budgetReserved =
        windows.length === 2 &&
        calls < callsPerHour &&
        windows.every(
          (window) =>
            window.goal &&
            window.evidence.some((evidence) =>
              ["artifact", "test", "dependency", "claim"].includes(
                evidence.kind,
              ),
            ),
        );
      if (budgetReserved) {
        this.db
          .prepare(
            "INSERT INTO watchdog_budget VALUES (?,1) ON CONFLICT(hour) DO UPDATE SET calls=calls+1",
          )
          .run(hour);
      }
      const session: AssessmentSession = {
        key,
        windows,
        generation: (previous?.generation ?? 0) + 1,
        leaseUntil: now + leaseMs,
        nextAttempt: now + 300_000,
        assessment: null,
        budgetReserved,
      };
      this.db
        .prepare("INSERT OR REPLACE INTO watchdog_assessments VALUES (?,?)")
        .run(key, JSON.stringify(session));
      this.db.exec("COMMIT");
      return session;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  finishAssessment(
    key: string,
    generation: number,
    now: number,
    assessment: Assessment,
    allowNudge = false,
  ): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT value FROM watchdog_assessments WHERE key=?")
        .get(key);
      const session = row && sessionSchema.parse(JSON.parse(String(row.value)));
      if (
        !session ||
        session.generation !== generation ||
        session.leaseUntil <= now
      ) {
        this.db.exec("COMMIT");
        return false;
      }
      session.assessment = assessment;
      session.leaseUntil = 0;
      this.db
        .prepare("UPDATE watchdog_assessments SET value=? WHERE key=?")
        .run(JSON.stringify(session), key);
      // Immutable assessment receipts retain each outcome across later scans/reopen.
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS watchdog_assessment_receipts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
      );
      this.db
        .prepare("INSERT INTO watchdog_assessment_receipts VALUES (?,?)")
        .run(`${key}:${generation}`, JSON.stringify(session));
      if (
        allowNudge &&
        assessment.verdict === "stalled" &&
        assessment.suggestedAction === "nudge"
      ) {
        const target = session.windows.at(-1);
        if (target?.activeRun !== null && target?.activeRun !== undefined) {
          this.db.exec(
            "CREATE TABLE IF NOT EXISTS watchdog_actions (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
          );
          const operationId = `progress:${key}:nudge`;
          const action: PendingNudge = {
            operationId,
            session: key,
            assessmentGeneration: generation,
            incident: `progress:${key}`,
            ticket: target.ticket,
            assignment: target.assignment,
            expectedRevision: target.executionRevision,
            expectedRun: target.activeRun,
            generation: 0,
            leaseUntil: 0,
            nextAttempt: now,
            failures: 0,
            status: "pending",
            receipt: null,
          };
          this.db
            .prepare("INSERT OR IGNORE INTO watchdog_actions VALUES (?,?)")
            .run(operationId, JSON.stringify(action));
        }
      }
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  actions(limit = 100, offset = 0): PendingNudge[] {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS watchdog_actions (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    return this.db
      .prepare(
        "SELECT value FROM watchdog_actions ORDER BY key LIMIT ? OFFSET ?",
      )
      .all(limit, offset)
      .map((row) => actionSchema.parse(JSON.parse(String(row.value))));
  }
  claimNudge(now: number, leaseMs: number): PendingNudge | undefined {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      let claimed: PendingNudge | undefined;
      this.actions(1); // Ensure table exists on a fresh store.
      const pending = this.db
        .prepare(
          "SELECT value FROM watchdog_actions WHERE json_extract(value,'$.status')='pending' ORDER BY key LIMIT 100",
        )
        .all();
      for (const pendingRow of pending) {
        const action = actionSchema.parse(JSON.parse(String(pendingRow.value)));
        if (
          action.status !== "pending" ||
          action.nextAttempt > now ||
          action.leaseUntil > now
        ) {
          continue;
        }
        const row = this.db
          .prepare("SELECT value FROM watchdog_assessments WHERE key=?")
          .get(action.session);
        const session =
          row && sessionSchema.parse(JSON.parse(String(row.value)));
        if (
          action.expectedRun === null ||
          !session ||
          session.generation !== action.assessmentGeneration ||
          session.assessment?.verdict !== "stalled"
        ) {
          action.status = "stale";
        } else {
          action.generation++;
          action.leaseUntil = now + leaseMs;
          claimed = action;
        }
        this.db
          .prepare("UPDATE watchdog_actions SET value=? WHERE key=?")
          .run(JSON.stringify(action), action.operationId);
        if (claimed) {
          break;
        }
      }
      this.db.exec("COMMIT");
      return claimed;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  finishNudge(
    operationId: string,
    generation: number,
    now: number,
    receipt: NudgeReceipt | undefined,
  ): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT value FROM watchdog_actions WHERE key=?")
        .get(operationId);
      const action = row && actionSchema.parse(JSON.parse(String(row.value)));
      if (
        !action ||
        action.generation !== generation ||
        action.leaseUntil <= now ||
        action.status !== "pending"
      ) {
        this.db.exec("COMMIT");
        return false;
      }
      action.leaseUntil = 0;
      if (receipt) {
        action.receipt = receipt;
        action.status = receipt.status;
      } else {
        action.failures++;
        action.nextAttempt =
          now + Math.min(300_000, 1000 * 2 ** action.failures);
        if (action.failures >= 6) {
          action.status = "circuit-open";
        }
      }
      this.db
        .prepare("UPDATE watchdog_actions SET value=? WHERE key=?")
        .run(JSON.stringify(action), operationId);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  /** Exact immutable stored JSON, available only through authenticated diagnostic composition. */
  assessmentReceiptText(receipt: string): string | undefined {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS watchdog_assessment_receipts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    const row = this.db
      .prepare("SELECT value FROM watchdog_assessment_receipts WHERE key=?")
      .get(receipt);
    return row ? String(row.value) : undefined;
  }
  assessmentReceipts(limit = 100, offset = 0): AssessmentSession[] {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS watchdog_assessment_receipts (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT",
    );
    return this.db
      .prepare(
        "SELECT value FROM watchdog_assessment_receipts ORDER BY key LIMIT ? OFFSET ?",
      )
      .all(limit, offset)
      .map((row) => sessionSchema.parse(JSON.parse(String(row.value))));
  }
  list(limit = 100, offset = 0): Incident[] {
    return this.db
      .prepare(
        "SELECT value FROM watchdog_incidents ORDER BY key LIMIT ? OFFSET ?",
      )
      .all(limit, offset)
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
  observe(key: string, now: number, assessment?: Assessment): Incident {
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
      if (assessment) {
        value.assessment = assessment;
      }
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
