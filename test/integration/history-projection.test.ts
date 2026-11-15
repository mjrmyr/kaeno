import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineDoc, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import {
  appendHistory,
  readHistory,
  type HistoryEvent,
} from "../../src/core/router/index.ts";
import {
  History,
  HistoryStore,
  type JournalSource,
} from "../../src/extensions/history/index.ts";

it("projects public journal records, survives both databases reopening, and never scans unrelated documents", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-projection-"));
  async function open() {
    return Harness.open(
      await openNodeSqliteStorage(join(directory, "durable.sqlite")),
      { registry: createRegistry(), models: createModels() },
      context,
    );
  }
  let harness = await open();
  let database = new DatabaseSync(join(directory, "kaeno.sqlite"));
  const source: JournalSource<HistoryEvent> = {
    read: (after, limit) => readHistory(harness, after, limit, context),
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
  let history = new History(new HistoryStore(database), source);
  try {
    const UnrelatedDoc = defineDoc({
      kind: "test.private-memory-transcript",
      version: 1,
      scope: "session",
      initial: () => ({ body: "" }),
    });
    await harness.commit(async (tx) => {
      const unrelated = await tx.doc(UnrelatedDoc);
      unrelated.body = "PRIVATE_SENTINEL_NEVER_INDEX";
      for (let index = 0; index < 120; index++) {
        await appendHistory(
          tx,
          {
            kind: "ticket-report",
            ticket: "k1",
            key: `r${index}`,
            workId: 1,
            report: {
              state: "ready",
              summary: `Orion CI fix https://github.com/example/repo/pull/${index}`,
              at: index,
            },
          },
          index,
        );
      }
    }, context);
    await history.catchUp();
    const first = await history.search({
      query: "Orion CI",
      kind: "ticket-report",
      ref: "ticket:k1",
      limit: 1,
    });
    expect(first.items[0]).toMatchObject({
      event: "history:1",
      ref: "ticket:k1",
    });
    expect(first.status).toMatchObject({
      applied: 120,
      observedWatermark: 120,
      lag: 0,
      coverage: "journal-since-cutover",
    });
    expect(
      (await history.search({ query: "PRIVATE_SENTINEL_NEVER_INDEX" })).items,
    ).toEqual([]);
    await history.close();
    database.close();
    await harness.close(context);
    harness = await open();
    database = new DatabaseSync(join(directory, "kaeno.sqlite"));
    history = new History(new HistoryStore(database), source);
    expect(history.status().applied).toBe(120);
    await harness.commit(async (tx) => {
      await appendHistory(tx, {
        kind: "transition",
        ticket: "k1",
        status: "ended",
        reason: "Orion complete",
      });
    }, context);
    const caughtUp = await history.search({
      query: "Orion",
      kind: "transition",
    });
    expect(caughtUp.items.map((item) => item.event)).toEqual(["history:121"]);
    expect(caughtUp.status.applied).toBe(121);
    const exact = await history.read(1);
    if (!exact.found) {
      throw new Error("Missing immutable report");
    }
    expect(exact.text).toContain("https://github.com/example/repo/pull/0");
    const next = await history.search({
      query: "Orion CI",
      kind: "ticket-report",
      ref: "ticket:k1",
      limit: 50,
      cursor: first.nextCursor,
    });
    expect(next.watermark).toBe(120);
    expect(next.items[0]?.event).toBe("history:2");
    // Reset is a real SQL transaction. Interrupt replay with both files closed,
    // then resume from its committed checkpoint without changing source IDs.
    const resetStore = new HistoryStore(database);
    resetStore.reset();
    expect(resetStore.checkpoint()).toBe(0);
    expect(resetStore.search({ query: "Orion" }).items).toEqual([]);
    const batch = await source.read(0, 50);
    resetStore.apply(batch.items.map(source.project), 50);
    await history.close();
    database.close();
    await harness.close(context);
    harness = await open();
    database = new DatabaseSync(join(directory, "kaeno.sqlite"));
    history = new History(new HistoryStore(database), source);
    expect(history.status().applied).toBe(50);
    const rebuilt = await history.search({ query: "Orion", limit: 50 });
    expect(rebuilt.status).toMatchObject({ applied: 121, lag: 0 });
    expect(rebuilt.items[0]?.event).toBe("history:1");
    await history.rebuild();
    expect(history.status()).toMatchObject({ applied: 121, lag: 0 });
    expect(await history.read(1)).toEqual(exact);
  } finally {
    await history.close();
    database.close();
    await harness.close(context);
    await rm(directory, { recursive: true, force: true });
  }
});
