import {
  defineDoc,
  defineDocFamily,
  type Harness,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord";
import type { Stored } from "../durable/index.ts";
import {
  RouterDoc,
  TriggerDoc,
  TicketDoc,
  ticketThreads,
  type TicketInput,
  type TicketReport,
  type TriggerRecord,
} from "./model.ts";
import { createHash } from "node:crypto";

/** Immutable source records. Tool transcripts and owner-memory payloads are never ingested. */
export type HistoryPayload = (
  | { kind: "trigger"; trigger: Stored<TriggerRecord> }
  | {
      kind: "ticket-created";
      ticket: string;
      title: string;
      origin: string;
      conversation: number;
      threads?: string[];
    }
  | { kind: "input"; ticket: string; input: Stored<TicketInput> }
  | {
      kind: "ticket-report";
      ticket: string;
      key: string;
      workId: number | null;
      report: Stored<TicketReport>;
    }
  | {
      kind: "assignment";
      ticket: string;
      number?: number;
      workId: number;
      startedAt: number;
    }
  | {
      kind: "thread-membership";
      ticket: string;
      thread: string;
      subscribed: boolean;
    }
  | {
      kind: "assignment-ended";
      ticket: string;
      workId: number;
      endedAt: number;
    }
  | { kind: "transition"; ticket: string; status: string; reason?: string }
) & { threads?: string[]; assignmentNumber?: number };
export interface HistoryEvent {
  sequence: number;
  at: number;
  payload: HistoryPayload;
  provenance?: "journal" | "retained-backfill";
}
export const HistoryHead = defineDoc<{ next: number }>({
  kind: "kaeno.history-head",
  version: 1,
  scope: "session",
  initial: () => ({ next: 1 }),
});
export const HistoryDoc = defineDocFamily<
  Stored<HistoryEvent>,
  Stored<HistoryEvent> | null
>({
  kind: "kaeno.history-event",
  version: 1,
  scope: "session",
  family: true,
  initial: (seed) => {
    if (!seed) {
      throw new Error("Unknown history event");
    }
    return seed;
  },
});
const HistoryReceipt = defineDocFamily<{ sequence: number }, null>({
  kind: "kaeno.history-receipt",
  version: 1,
  scope: "session",
  family: true,
  initial: () => ({ sequence: 0 }),
});
function identity(payload: HistoryPayload): string {
  switch (payload.kind) {
    case "trigger":
      return `trigger:${payload.trigger.id}`;
    case "ticket-created":
      return `ticket:${payload.ticket}`;
    case "ticket-report":
      return `report:${payload.ticket}:${JSON.stringify(payload.report)}`;
    case "assignment":
      return `assignment:${payload.ticket}:${payload.workId}`;
    case "assignment-ended":
      return `ended:${payload.ticket}:${payload.workId}`;
    case "input":
      return `input:${payload.ticket}:${payload.input.id}`;
    default:
      return JSON.stringify(payload);
  }
}
async function receipt(tx: Tx, payload: HistoryPayload) {
  return tx.doc(
    HistoryReceipt,
    createHash("sha256").update(identity(payload)).digest("hex"),
    null,
  );
}
export async function appendHistory(
  tx: Tx,
  payload: HistoryPayload,
  at = Date.now(),
  provenance: "journal" | "retained-backfill" = "journal",
): Promise<number> {
  const head = await tx.doc(HistoryHead);
  const sequence = head.next++;
  await tx.doc(HistoryDoc, String(sequence), {
    sequence,
    at,
    provenance,
    // Durable documents are transaction proxies; materialize JSON, not proxy identity.
    payload: JSON.parse(JSON.stringify(payload)),
  });
  await linkHistory(tx, { sequence, at, payload });
  (await receipt(tx, payload)).sequence = sequence;
  return sequence;
}
export interface HistoryPage {
  items: Stored<HistoryEvent>[];
  nextCursor: number;
  watermark: number;
  coverage: "journal-since-cutover";
}
/** Public durable document reads only; cursor is an exclusive monotonic sequence. */
export async function readHistory(
  harness: Harness,
  after: number,
  limit: number,
  context: Context,
): Promise<HistoryPage> {
  if (
    !Number.isSafeInteger(after) ||
    after < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500
  ) {
    throw new Error("History cursor/limit out of range");
  }
  const head = await harness.snapshot(HistoryHead, context);
  const watermark = (head?.next ?? 1) - 1;
  const items: Stored<HistoryEvent>[] = [];
  for (
    let sequence = after + 1;
    sequence <= Math.min(watermark, after + limit);
    sequence++
  ) {
    const event = await harness.snapshot(HistoryDoc, String(sequence), context);
    if (!event) {
      throw new Error(`History gap at ${sequence}`);
    }
    items.push(event);
  }
  return {
    items,
    nextCursor: items.at(-1)?.sequence ?? after,
    watermark,
    coverage: "journal-since-cutover",
  };
}

/** Public sessions have no MVCC snapshot API. Counters are pinned atomically, but
 * retained ticket caches are sampled when scanned, never described as old snapshots. */
export const HistoryBackfill = defineDoc<{
  phase: "new" | "receipts" | "triggers" | "tickets" | "complete";
  watermark: number;
  nextTrigger: number;
  nextTicket: number;
  cursor: number;
}>({
  kind: "kaeno.history-backfill",
  version: 1,
  scope: "session",
  initial: () => ({
    phase: "new",
    watermark: 0,
    nextTrigger: 1,
    nextTicket: 1,
    cursor: 1,
  }),
});
export async function backfillHistory(tx: Tx, limit = 10): Promise<void> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Invalid backfill bound");
  }
  const state = await tx.doc(HistoryBackfill);
  if (state.phase === "new") {
    const router = await tx.doc(RouterDoc);
    const head = await tx.doc(HistoryHead);
    state.watermark = head.next - 1;
    state.nextTrigger = router.nextTrigger;
    state.nextTicket = router.nextTicket;
    state.phase = "receipts";
  }
  async function retain(payload: HistoryPayload, at: number) {
    if (!(await receipt(tx, payload)).sequence) {
      await appendHistory(tx, payload, at, "retained-backfill");
    }
  }
  for (let count = 0; count < limit && state.phase !== "complete"; count++) {
    if (state.phase === "receipts") {
      if (state.cursor > state.watermark) {
        state.phase = "triggers";
        state.cursor = 1;
        continue;
      }
      const event = await tx.doc(HistoryDoc, String(state.cursor++), null);
      (await receipt(tx, event.payload)).sequence = event.sequence;
      await linkHistory(tx, event);
    } else if (state.phase === "triggers") {
      if (state.cursor >= state.nextTrigger) {
        state.phase = "tickets";
        state.cursor = 1;
        continue;
      }
      const trigger = await tx.doc(TriggerDoc, `t${state.cursor++}`, null);
      await retain({ kind: "trigger", trigger }, trigger.at);
    } else if (state.phase === "tickets") {
      if (state.cursor >= state.nextTicket) {
        state.phase = "complete";
        continue;
      }
      const ticket = await tx.doc(TicketDoc, `k${state.cursor++}`, null);
      await retain(
        {
          kind: "ticket-created",
          ticket: ticket.id,
          title: ticket.title,
          origin: ticket.origin,
          conversation: ticket.conversation,
          threads: ticketThreads(ticket),
        },
        ticket.createdAt,
      );
      for (const report of ticket.reports) {
        await retain(
          {
            kind: "ticket-report",
            ticket: ticket.id,
            key: `retained:${report.at}`,
            workId: null,
            report,
          },
          report.at,
        );
      }
      for (const assignment of ticket.assignments) {
        await retain(
          {
            kind: "assignment",
            ticket: ticket.id,
            ...(assignment.number !== undefined
              ? { number: assignment.number }
              : {}),
            workId: assignment.workId,
            startedAt: assignment.startedAt,
          },
          assignment.startedAt,
        );
        if (assignment.endedAt !== undefined) {
          await retain(
            {
              kind: "assignment-ended",
              ticket: ticket.id,
              workId: assignment.workId,
              ...(assignment.number !== undefined
                ? { assignmentNumber: assignment.number }
                : {}),
              endedAt: assignment.endedAt,
            },
            assignment.endedAt,
          );
        }
      }
      for (const thread of ticketThreads(ticket)) {
        await retain(
          {
            kind: "thread-membership",
            ticket: ticket.id,
            thread,
            subscribed: true,
          },
          ticket.updatedAt,
        );
      }
    }
  }
}

const HistoryGraphHead = defineDocFamily<{ next: number }, null>({
  kind: "kaeno.history-graph-head",
  version: 1,
  scope: "session",
  family: true,
  initial: () => ({ next: 1 }),
});
const HistoryGraphEdge = defineDocFamily<{ sequence: number }, number>({
  kind: "kaeno.history-graph-edge",
  version: 1,
  scope: "session",
  family: true,
  initial: (sequence) => ({ sequence }),
});
const HistoryGraphReceipt = defineDocFamily<{ applied: boolean }, null>({
  kind: "kaeno.history-graph-receipt",
  version: 1,
  scope: "session",
  family: true,
  initial: () => ({ applied: false }),
});
function graphKey(ref: string): string {
  return createHash("sha256").update(ref).digest("hex");
}
/** Typed relations only, including lifecycle history rather than mutable membership. */
function references(payload: HistoryPayload): string[] {
  const refs = new Set<string>();
  for (const thread of payload.threads ?? []) {
    refs.add(`thread:${thread}`);
  }
  if ("ticket" in payload && payload.assignmentNumber !== undefined) {
    refs.add(`assignment:${payload.ticket}:${payload.assignmentNumber}`);
  }
  if (payload.kind === "trigger") {
    refs.add(`trigger:${payload.trigger.id}`);
    for (const thread of payload.trigger.threads) {
      refs.add(`thread:${thread}`);
    }
  } else if ("ticket" in payload) {
    refs.add(`ticket:${payload.ticket}`);
    if (payload.kind === "ticket-created") {
      refs.add(`trigger:${payload.origin}`);
      for (const thread of payload.threads ?? []) {
        refs.add(`thread:${thread}`);
      }
    } else if (payload.kind === "thread-membership") {
      refs.add(`thread:${payload.thread}`);
    } else if (payload.kind === "input" && payload.input.trigger) {
      refs.add(`trigger:${payload.input.trigger}`);
    } else if (payload.kind === "ticket-report") {
      refs.add(`report:${payload.ticket}:${payload.key}`);
    }
    if ("workId" in payload && payload.workId !== null) {
      refs.add(`work:${payload.workId}`);
    }
    if (payload.kind === "assignment" && payload.number !== undefined) {
      refs.add(`assignment:${payload.ticket}:${payload.number}`);
    }
  }
  return [...refs];
}
async function linkHistory(tx: Tx, event: HistoryEvent): Promise<void> {
  const applied = await tx.doc(
    HistoryGraphReceipt,
    String(event.sequence),
    null,
  );
  if (applied.applied) {
    return;
  }
  for (const ref of references(event.payload)) {
    const key = graphKey(ref);
    const head = await tx.doc(HistoryGraphHead, key, null);
    await tx.doc(HistoryGraphEdge, `${key}:${head.next++}`, event.sequence);
  }
  applied.applied = true;
}
/** Fixed per-reference watermark, independent of hot rings and later appends.
 * Ordering is durable link insertion order (legacy links may be added after newer journal events). */
export async function readHistoryGraph(
  harness: Harness,
  ref: string,
  after: number,
  limit: number,
  context: Context,
  watermark?: number,
): Promise<HistoryPage> {
  if (
    !ref ||
    ref.length > 1000 ||
    !Number.isSafeInteger(after) ||
    after < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50
  ) {
    throw new Error("Invalid history graph page");
  }
  const key = graphKey(ref);
  const head = await harness.snapshot(HistoryGraphHead, key, context);
  const available = (head?.next ?? 1) - 1;
  const pinned = watermark ?? available;
  if (!Number.isSafeInteger(pinned) || pinned < after || pinned > available) {
    throw new Error("Invalid history graph watermark");
  }
  const items: Stored<HistoryEvent>[] = [];
  const end = Math.min(pinned, after + limit);
  for (let ordinal = after + 1; ordinal <= end; ordinal++) {
    const edge = await harness.snapshot(
      HistoryGraphEdge,
      `${key}:${ordinal}`,
      context,
    );
    const event =
      edge &&
      (await harness.snapshot(HistoryDoc, String(edge.sequence), context));
    if (!event) {
      throw new Error("History graph gap");
    }
    items.push(event);
  }
  return {
    items,
    nextCursor: end,
    watermark: pinned,
    coverage: "journal-since-cutover",
  };
}
