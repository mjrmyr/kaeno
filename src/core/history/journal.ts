import {
  defineDoc,
  defineDocFamily,
  type Harness,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord";
import { createHash } from "node:crypto";
import type { Stored } from "../durable/index.ts";
import type {
  TicketInput,
  TicketReport,
  TriggerRecord,
} from "../router/index.ts";

export type HistoryPayload = (
  | { kind: "trigger"; trigger: Stored<TriggerRecord> }
  | {
      kind: "ticket-created";
      ticket: string;
      title: string;
      origin: string;
      conversation: number;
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
      number: number;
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
export async function appendHistory(
  tx: Tx,
  payload: HistoryPayload,
  at = Date.now(),
): Promise<number> {
  const head = await tx.doc(HistoryHead);
  const sequence = head.next++;
  const stored: HistoryPayload = JSON.parse(JSON.stringify(payload));
  await tx.doc(HistoryDoc, String(sequence), {
    sequence,
    at,
    payload: stored,
  });
  await linkHistory(tx, sequence, stored);
  return sequence;
}
export interface HistoryPage {
  items: Stored<HistoryEvent>[];
  nextCursor: number;
  watermark: number;
}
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
  };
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
function graphKey(ref: string): string {
  return createHash("sha256").update(ref).digest("hex");
}
function references(payload: HistoryPayload): string[] {
  const refs = new Set<string>();
  for (const thread of payload.threads ?? []) {
    refs.add(`thread:${thread}`);
  }
  if (payload.kind === "trigger") {
    refs.add(`trigger:${payload.trigger.id}`);
    for (const thread of payload.trigger.threads) {
      refs.add(`thread:${thread}`);
    }
    return [...refs];
  }
  refs.add(`ticket:${payload.ticket}`);
  if (payload.assignmentNumber !== undefined) {
    refs.add(`assignment:${payload.ticket}:${payload.assignmentNumber}`);
  }
  if (payload.kind === "ticket-created") {
    refs.add(`trigger:${payload.origin}`);
  } else if (payload.kind === "thread-membership") {
    refs.add(`thread:${payload.thread}`);
  } else if (payload.kind === "input" && payload.input.trigger) {
    refs.add(`trigger:${payload.input.trigger}`);
  } else if (payload.kind === "ticket-report") {
    refs.add(`report:${payload.ticket}:${payload.key}`);
  } else if (payload.kind === "assignment") {
    refs.add(`assignment:${payload.ticket}:${payload.number}`);
  }
  if ("workId" in payload && payload.workId !== null) {
    refs.add(`work:${payload.workId}`);
  }
  return [...refs];
}
async function linkHistory(
  tx: Tx,
  sequence: number,
  payload: HistoryPayload,
): Promise<void> {
  for (const ref of references(payload)) {
    const key = graphKey(ref);
    const head = await tx.doc(HistoryGraphHead, key, null);
    await tx.doc(HistoryGraphEdge, `${key}:${head.next++}`, sequence);
  }
}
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
  return { items, nextCursor: end, watermark: pinned };
}
