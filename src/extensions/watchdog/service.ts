import type { NudgeExecutor } from "./actions.ts";
import { z } from "zod";
import { windowSchema, type SemanticAssessor } from "./assessment.ts";
import type { Incident, WatchdogStore } from "./store.ts";

const snapshotSchema = z.object({
  version: z.literal(1),
  observedAt: z.number(),
  watermark: z.number().int().nonnegative(),
  coverage: z.literal("journal-since-cutover"),
  nextCursor: z.number().int().nonnegative().safe().nullable(),
  works: z
    .array(
      z.object({
        ticket: z.string().regex(/^k[0-9]+$/),
        assignment: z.number().int().positive().nullable(),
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
  read(cursor: number): Promise<unknown>;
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
  private async deliver(incident: Incident, now: () => number): Promise<void> {
    const { store, notify } = this.options;
    const lease = store.claim(incident.key, now(), 30_000);
    if (!lease) {
      return;
    }
    let delivered = false;
    try {
      await notify(lease, `${lease.key}:${lease.firstSeen}`);
      delivered = true;
    } catch {
      /* Retry from the durable independent notification receipt. */
    }
    store.finish(lease.key, lease.generation, now(), delivered);
  }
  async scan(): Promise<Observation | undefined> {
    const { store, read } = this.options;
    const now = this.options.now ?? Date.now;
    let snapshot: Observation | undefined;
    try {
      const cursor = store.scanCursor();
      snapshot = snapshotSchema.parse(await read(cursor));
      // An old cached response is not a live main host.
      if (Math.abs(now() - snapshot.observedAt) > 120_000) {
        throw new Error("Stale observation");
      }
      store.advanceScanCursor(cursor, snapshot.nextCursor);
      store.resolve("main-unreachable", now());
    } catch {
      snapshot = undefined;
      const incident = store.observe("main-unreachable", now());
      // Require two scan windows; endpoint failure alone does not authorize restart.
      if (incident.observations >= 2) {
        await this.deliver(incident, now);
      }
    }
    for (const work of snapshot?.works ?? []) {
      store.resolvePriorProgress(work.ticket, work.assignment, now());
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
        const parsed = windowSchema.safeParse(evidence);
        const coherent =
          parsed.success &&
          parsed.data.ticket === work.ticket &&
          parsed.data.assignment === work.assignment &&
          parsed.data.executionRevision === work.executionRevision &&
          parsed.data.activeRun === work.activeRun;
        let assessment;
        try {
          assessment = await this.options.assessor.observe(
            coherent ? parsed.data : fallback,
          );
        } catch {
          assessment = await this.options.assessor.observe(fallback);
        }
        const key = `progress:${work.ticket}:${work.assignment}`;
        if (
          assessment &&
          ["stalled", "drifting"].includes(assessment.verdict)
        ) {
          const incident = store.observe(key, now(), assessment);
          await this.deliver(incident, now);
        } else if (
          assessment &&
          ["healthy", "waiting"].includes(assessment.verdict)
        ) {
          store.resolve(key, now());
        }
      }
    }
    for (const incident of store.pendingNotifications(now())) {
      if (
        !incident.key.startsWith("progress:") ||
        incident.resolvedAt !== null
      ) {
        continue;
      }
      const target = /^progress:(k[0-9]+):([0-9]+)$/.exec(incident.key);
      const current = snapshot?.works.find(
        (work) => work.ticket === target?.[1],
      );
      if (current && current.assignment !== Number(target?.[2])) {
        store.resolve(incident.key, now());
      } else {
        await this.deliver(incident, now);
      }
    }
    await this.options.nudges?.flush();
    return snapshot;
  }
}
