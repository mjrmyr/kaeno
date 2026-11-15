import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import type { DatabaseSync } from "node:sqlite";
import {
  readHistory,
  readHistoryGraph,
  type HistoryEvent,
  type KaenoExtension,
} from "../../core/application/index.ts";
import {
  History,
  HistoryStore,
  historyExtension,
  type IndexEvent,
} from "../../extensions/history/index.ts";

function project(event: HistoryEvent): IndexEvent {
  const { payload } = event;
  return {
    sequence: event.sequence,
    at: event.at,
    kind: payload.kind,
    ref:
      payload.kind === "trigger"
        ? `trigger:${payload.trigger.id}`
        : `ticket:${payload.ticket}`,
    text: JSON.stringify(payload),
  };
}

export function composeHistory(database: DatabaseSync): {
  contribution: { runtime: KaenoExtension };
  start(harness: Harness, onError: (error: unknown) => void): void;
  close(): Promise<void>;
} {
  let source: Harness | undefined;
  function connected(): Harness {
    if (!source) {
      throw new Error("History journal is not connected yet");
    }
    return source;
  }
  const history = new History(new HistoryStore(database), {
    read: (after, limit) =>
      readHistory(connected(), after, limit, BACKGROUND_CONTEXT),
    graph: (ref, after, limit, watermark) =>
      readHistoryGraph(
        connected(),
        ref,
        after,
        limit,
        BACKGROUND_CONTEXT,
        watermark,
      ),
    project,
  });
  return {
    contribution: { runtime: historyExtension(history) },
    start(harness, onError) {
      source = harness;
      history.start(onError);
    },
    close: () => history.close(),
  };
}
