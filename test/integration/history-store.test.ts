import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HistoryStore,
  literalQuery,
  type IndexEvent,
} from "../../src/core/history/index.ts";

function event(sequence: number, text = "Orion CI fix"): IndexEvent {
  return {
    sequence,
    at: sequence,
    kind: "ticket-report",
    refs: ["ticket:k1", `agent:${sequence}`],
    text,
  };
}

describe("historical projection", () => {
  it("reopens at its committed checkpoint and replays idempotently", () => {
    const directory = mkdtempSync(join(tmpdir(), "kaeno-history-"));
    const path = join(directory, "projection.sqlite");
    let database = new DatabaseSync(path);
    try {
      let store = new HistoryStore(database);
      store.apply([event(1)], 1);
      database.close();
      database = new DatabaseSync(path);
      store = new HistoryStore(database);
      expect(store.checkpoint()).toBe(1);
      store.apply([event(1), event(2)], 2);
      expect(
        store.search({ query: "Orion" }).items.map((item) => item.event),
      ).toEqual(["history:1", "history:2"]);
    } finally {
      database.close();
      rmSync(directory, { recursive: true });
    }
  });

  it("rolls rows and FTS back together if a batch has a gap", () => {
    const database = new DatabaseSync(":memory:");
    try {
      const store = new HistoryStore(database);
      expect(() => store.apply([event(1), event(3)], 3)).toThrow("gap");
      expect(store.checkpoint()).toBe(0);
      expect(store.search({ query: "Orion" }).items).toEqual([]);
      store.apply([event(1)], 1);
      expect(store.search({ query: "Orion" }).items).toHaveLength(1);
    } finally {
      database.close();
    }
  });

  it("pins sequence pagination during ingestion and binds cursors to filters", () => {
    const database = new DatabaseSync(":memory:");
    try {
      const store = new HistoryStore(database);
      store.apply([event(1), event(2)], 2);
      const first = store.search({ query: "Orion", limit: 1 });
      store.apply([event(3)], 3);
      const second = store.search({
        query: "Orion",
        limit: 1,
        cursor: first.nextCursor,
      });
      expect(second.items.map((item) => item.event)).toEqual(["history:2"]);
      expect(second.nextCursor).toBeUndefined();
      expect(second.watermark).toBe(2);
      expect(() =>
        store.search({ query: "other", cursor: first.nextCursor }),
      ).toThrow("match");
      expect(
        store.search({ query: "Orion", ref: "ticket:missing" }).items,
      ).toEqual([]);
      expect(
        store.search({ query: "", ref: "agent:2" }).items.map((item) => ({
          event: item.event,
          refs: item.refs,
        })),
      ).toEqual([{ event: "history:2", refs: ["agent:2", "ticket:k1"] }]);
      expect(store.search({ query: "" }).items).toEqual([]);
    } finally {
      database.close();
    }
  });

  it("treats operators as literals and bounds inputs and outputs", () => {
    expect(literalQuery('" OR * NEAR(Orion) - title:foo')).toBe(
      '"OR" AND "NEAR" AND "Orion" AND "title" AND "foo"',
    );
    const database = new DatabaseSync(":memory:");
    try {
      const store = new HistoryStore(database);
      store.apply([event(1, "Orion ".repeat(10000))], 1);
      expect(store.search({ query: "Orion" }).items[0]?.excerpt.length).toBe(
        320,
      );
      expect(() => store.search({ query: "a".repeat(513) })).toThrow();
      expect(() => store.search({ query: "Orion", limit: 1000 })).toThrow();
      expect(store.search({ query: "***" }).items).toEqual([]);
      expect(store.search({ query: "' OR 1=1 --" }).items).toEqual([]);
    } finally {
      database.close();
    }
  });
});
