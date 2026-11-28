import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  History,
  HistoryStore,
  historyExtension,
  HISTORY_TOOLS,
  type HistoryEvent,
  type JournalReader,
} from "./index.ts";

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) {
    database.close();
  }
});
function setup(events: HistoryEvent[]) {
  const database = new DatabaseSync(":memory:");
  databases.push(database);
  const store = new HistoryStore(database);
  const read = vi.fn<JournalReader>(async (after, limit) => {
    const items = events
      .filter((event) => event.sequence > after)
      .slice(0, limit);
    return {
      items,
      nextCursor: items.at(-1)?.sequence ?? after,
      watermark: events.length,
    };
  });
  return { history: new History(store, read), store, read };
}
function journal(sequence: number, text = "Orion report"): HistoryEvent {
  return {
    sequence,
    at: sequence,
    payload: {
      kind: "ticket-report",
      ticket: "k1",
      key: `r${sequence}`,
      agentRunId: 7,
      report: { state: "ready", summary: text, at: sequence },
    },
  };
}

describe("history journal service", () => {
  it("catches up in bounded batches and reports lag", async () => {
    const events = Array.from({ length: 1001 }, (_, index) =>
      journal(index + 1),
    );
    const { history, read } = setup(events);
    await history.catchUp();
    expect(read).toHaveBeenCalledTimes(10);
    expect(history.status()).toMatchObject({
      applied: 1000,
      lag: 1,
    });
    await history.catchUp();
    expect(history.status()).toMatchObject({ applied: 1001, lag: 0 });
    await history.close();
  });

  it("reads exact events from source before any projection catches up", async () => {
    const { history, store } = setup([journal(1)]);
    const result = await history.read(1);
    expect(result.found).toBe(true);
    if (!result.found) {
      throw new Error("Missing source");
    }
    expect(JSON.parse(result.text)).toEqual(journal(1));
    expect(store.checkpoint()).toBe(0);
    expect(await history.read(2)).toEqual({ found: false });
    expect((await history.page(0, 1)).items[0]).toMatchObject({
      event: "history:1",
      refs: ["ticket:k1", "report:k1:r1", "agent:7"],
    });
    await history.close();
  });

  it("windows source payloads without splitting UTF-16 surrogate pairs", async () => {
    const event = journal(1, "x😀y".repeat(5000));
    const { history } = setup([event]);
    const expected = JSON.stringify(event);
    let offset = 0;
    let actual = "";
    while (offset < expected.length) {
      const page = await history.read(1, offset, 19);
      if (!page.found) {
        throw new Error("Missing source");
      }
      actual += page.text;
      expect(page.text).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
      if (page.nextOffset === undefined) {
        break;
      }
      offset = page.nextOffset;
    }
    expect(actual).toBe(expected);
    const insidePair = expected.indexOf("😀") + 1;
    await expect(history.read(1, insidePair)).rejects.toThrow("surrogate");
    await expect(history.read(1, 0, 9000)).rejects.toThrow();
    await history.close();
  });

  it("returns prior search evidence and a visible error when the source fails", async () => {
    const { history, read } = setup([journal(1)]);
    await history.catchUp();
    read.mockRejectedValueOnce(new Error("journal temporarily unavailable"));
    const result = await history.search({ query: "Orion" });
    expect(result.items).toHaveLength(1);
    expect(result.status.error).toContain("unavailable");
    await history.close();
  });

  it("polls on restart without relying on commit callbacks and stops cleanly", async () => {
    vi.useFakeTimers();
    const events = [journal(1)];
    const { history } = setup(events);
    try {
      history.start(() => {});
      await history.catchUp();
      events.push(journal(2));
      await vi.advanceTimersByTimeAsync(1000);
      expect(history.status().applied).toBe(2);
      await history.close();
      events.push(journal(3));
      await vi.advanceTimersByTimeAsync(1000);
      expect(history.status().applied).toBe(2);
    } finally {
      await history.close();
      vi.useRealTimers();
    }
  });

  it("declares the history tools", async () => {
    const { history } = setup([]);
    const extension = historyExtension(history);
    expect(extension.tools?.map((tool) => tool.name)).toEqual([
      ...HISTORY_TOOLS,
    ]);
    await history.close();
  });
});
