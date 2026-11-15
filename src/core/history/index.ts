import type { Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { readHistory, readHistoryGraph, type HistoryEvent } from "./journal.ts";
import type { JournalSource } from "./service.ts";

export {
  appendHistory,
  HistoryDoc,
  HistoryHead,
  readHistory,
  readHistoryGraph,
} from "./journal.ts";
export type { HistoryEvent, HistoryPage, HistoryPayload } from "./journal.ts";
export { HistoryStore, literalQuery } from "./store.ts";
export type { HistoryHit, HistorySearch, IndexEvent } from "./store.ts";
export { History } from "./service.ts";
export type { JournalPage, JournalSource } from "./service.ts";
export { historyExtension, HISTORY_EXTENSION, HISTORY_TOOLS } from "./tools.ts";

export function journalSource(
  harness: () => Harness,
): JournalSource<HistoryEvent> {
  return {
    read: (after, limit) =>
      readHistory(harness(), after, limit, BACKGROUND_CONTEXT),
    graph: (ref, after, limit, watermark) =>
      readHistoryGraph(
        harness(),
        ref,
        after,
        limit,
        BACKGROUND_CONTEXT,
        watermark,
      ),
    project: (event) => ({
      sequence: event.sequence,
      at: event.at,
      kind: event.payload.kind,
      ref:
        event.payload.kind === "trigger"
          ? `trigger:${event.payload.trigger.id}`
          : `ticket:${event.payload.ticket}`,
      text: JSON.stringify(event.payload),
    }),
  };
}
