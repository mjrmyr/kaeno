import type { Harness } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { readHistory } from "./journal.ts";
import type { JournalReader } from "./service.ts";

export {
  appendHistory,
  HistoryDoc,
  HistoryHead,
  readHistory,
  references,
} from "./journal.ts";
export type { HistoryEvent, HistoryPage, HistoryPayload } from "./journal.ts";
export { HistoryStore, literalQuery } from "./store.ts";
export type { HistoryHit, HistorySearch, IndexEvent } from "./store.ts";
export { History, indexEventOf } from "./service.ts";
export type { JournalReader } from "./service.ts";
export { historyExtension, HISTORY_EXTENSION, HISTORY_TOOLS } from "./tools.ts";

export function journalReader(harness: () => Harness): JournalReader {
  return (after, limit) =>
    readHistory(harness(), after, limit, BACKGROUND_CONTEXT);
}
