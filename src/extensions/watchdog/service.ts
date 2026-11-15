import type { NudgeExecutor } from "./actions.ts";
import { z } from "zod";
import type { SemanticAssessor } from "./assessment.ts";
import type { Incident, WatchdogStore } from "./store.ts";

const snapshotSchema = z.object({
  version: z.literal(1),
  observedAt: z.number(),
  watermark: z.number().int().nonnegative(),
  coverage: z.literal("journal-since-cutover"),
  nextCursor: z.number().nullable(),
  works: z
    .array(
      z.object({
        ticket: z.string(),
        assignment: z.number().nullable(),
        executionRevision: z.number(),
        activeRun: z.number().int().positive().nullable().default(null),
        status: z.string(),
        updatedAt: z.number(),
        lastReportAt: z.number().nullable(),
        waitingOn: z.enum(["owner", "unknown"]),
      }),
    )
    .max(100),
});
export type Observation = z.infer<typeof snapshotSchema>;
export interface WatchdogOptions {
  store: WatchdogStore;
  read(): Promise<unknown>;
  readEvidence?(ticket: string): Promise<unknown>;
  /** Independent sink must reconcile this stable key after response loss. */
  notify(incident: Incident, deliveryKey: string): Promise<void>;
  now?: () => number;
  assessor?: SemanticAssessor;
  nudges?: NudgeExecutor;
}
/** Read-only loop. No inactivity threshold is treated as proof of a semantic stall. */
export class Watchdog {
  private readonly options: WatchdogOptions;
  constructor(options: WatchdogOptions) {
    this.options = options;
  }
  async scan(): Promise<Observation | undefined> {
    const { store, read, notify } = this.options;
    const now = this.options.now ?? Date.now;
    let snapshot: Observation | undefined;
    try {
      snapshot = snapshotSchema.parse(await read());
      // An old cached response is not a live main host.
      if (Math.abs(now() - snapshot.observedAt) > 120_000) {
        throw new Error("Stale observation");
      }
      store.resolve("main-unreachable", now());
    } catch {
      snapshot = undefined;
      const incident = store.observe("main-unreachable", now());
      // Require two scan windows; endpoint failure alone does not authorize restart.
      if (incident.observations >= 2) {
        const lease = store.claim(incident.key, now(), 30_000);
        if (lease) {
          let delivered = false;
          try {
            await notify(lease, `${lease.key}:${lease.firstSeen}`);
            delivered = true;
          } catch {
            /* Persist retry, never copy untrusted errors/credentials to evidence. */
          }
          store.finish(lease.key, lease.generation, now(), delivered);
        }
      }
    }
    if (snapshot && this.options.assessor) {
      for (const work of snapshot.works) {
        if (work.assignment === null) {
          continue;
        }
        if (!store.assessmentDue(`${work.ticket}:${work.assignment}`, now())) {
          continue;
        }
        const fallback = {
          ticket: work.ticket,
          assignment: work.assignment,
          executionRevision: work.executionRevision,
          activeRun: work.activeRun,
          observedAt: snapshot.observedAt,
          watermark: snapshot.watermark,
          goal: "",
          waitingOn: work.waitingOn,
          evidence: [],
        };
        let evidence: unknown;
        try {
          evidence = await this.options.readEvidence?.(work.ticket);
        } catch {
          /* Bounded evidence failure is unknown, not host outage proof. */
        }
        try {
          await this.options.assessor.observe(evidence ?? fallback);
        } catch {
          await this.options.assessor.observe(fallback);
        }
      }
    }
    await this.options.nudges?.flush();
    return snapshot;
  }
}
