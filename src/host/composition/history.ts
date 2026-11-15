import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { DatabaseSync } from "node:sqlite";
import {
  readHistory,
  type HistoryEvent,
} from "../../core/application/index.ts";
import {
  History,
  HistoryStore,
  historyExtension,
  type IndexEvent,
} from "../../extensions/history/index.ts";

function project(event: HistoryEvent): IndexEvent {
  const { payload } = event;
  const ref =
    payload.kind === "trigger"
      ? `trigger:${payload.trigger.id}`
      : `ticket:${payload.ticket}`;
  return {
    sequence: event.sequence,
    at: event.at,
    kind: payload.kind,
    ref,
    text: JSON.stringify(payload),
  };
}

/** Only journal payloads enter this projection; no event watchers or transcript scans. */
export function composeHistory(database: DatabaseSync): {
  contribution: {
    runtime: import("../../core/application/index.ts").KaenoExtension;
  };
  start(
    source: Parameters<typeof readHistory>[0],
    onError: (error: unknown) => void,
  ): void;
  close(): Promise<void>;
} {
  let harness: Parameters<typeof readHistory>[0] | undefined;
  const history = new History(new HistoryStore(database), {
    read: (after, limit) => {
      if (!harness) {
        throw new Error("History journal is not connected yet");
      }
      return readHistory(harness, after, limit, BACKGROUND_CONTEXT);
    },
    project,
  });
  return {
    contribution: { runtime: historyExtension(history) },
    start(
      source: Parameters<typeof readHistory>[0],
      onError: (error: unknown) => void,
    ) {
      harness = source;
      history.start(onError);
    },
    close: () => history.close(),
  };
}
