import { z } from "zod";
import type { WatchdogStore } from "./store.ts";
export const actionSchema = z.object({
  operationId: z.string(),
  session: z.string(),
  assessmentGeneration: z.number(),
  incident: z.string(),
  ticket: z.string(),
  assignment: z.number(),
  expectedRevision: z.number(),
  expectedRun: z.number().nullable().default(null),
  generation: z.number(),
  leaseUntil: z.number(),
  nextAttempt: z.number(),
  failures: z.number(),
  status: z.enum([
    "pending",
    "accepted",
    "stale",
    "not-authorized",
    "circuit-open",
  ]),
  receipt: z.unknown().nullable(),
});
export type PendingNudge = z.infer<typeof actionSchema>;
export const receiptSchema = z.strictObject({
  operationId: z.string(),
  status: z.enum(["accepted", "stale", "not-authorized"]),
  at: z.number(),
  submission: z.number().nullable(),
});
export type NudgeReceipt = z.infer<typeof receiptSchema>;
export class NudgeExecutor {
  private readonly store: WatchdogStore;
  private readonly send: (request: {
    operationId: string;
    incident: string;
    ticket: string;
    assignment: number;
    expectedRevision: number;
    expectedRun: number;
  }) => Promise<unknown>;
  private readonly now: () => number;
  constructor(
    store: WatchdogStore,
    send: NudgeExecutor["send"],
    now: () => number = Date.now,
  ) {
    this.store = store;
    this.send = send;
    this.now = now;
  }
  async flush(): Promise<void> {
    const action = this.store.claimNudge(this.now(), 30_000);
    if (!action || action.expectedRun === null) {
      return;
    }
    let receipt: NudgeReceipt | undefined;
    try {
      receipt = receiptSchema.parse(
        await this.send({
          operationId: action.operationId,
          incident: action.incident,
          ticket: action.ticket,
          assignment: action.assignment,
          expectedRevision: action.expectedRevision,
          expectedRun: action.expectedRun,
        }),
      );
      if (receipt.operationId !== action.operationId) {
        receipt = undefined;
      }
    } catch {
      /* Response loss retries the same durable operation ID, never a new nudge. */
    }
    this.store.finishNudge(
      action.operationId,
      action.generation,
      this.now(),
      receipt,
    );
  }
}
