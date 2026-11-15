import {
  defineDoc,
  defineDocFamily,
  type Harness,
  type Tx,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord";
import type { Stored } from "../durable/index.ts";
import type { TicketInput, TicketReport, TriggerRecord } from "./model.ts";

/** Immutable source records. Tool transcripts and owner-memory payloads are never ingested. */
export type HistoryPayload =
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
  | { kind: "transition"; ticket: string; status: string; reason?: string };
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
  await tx.doc(HistoryDoc, String(sequence), {
    sequence,
    at,
    // Durable documents are transaction proxies; materialize JSON, not proxy identity.
    payload: JSON.parse(JSON.stringify(payload)),
  });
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
