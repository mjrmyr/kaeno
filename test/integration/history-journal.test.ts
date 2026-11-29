import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  defineExtension,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { parseTaskId } from "../../src/core/durable/index.ts";
import { defineDelivery } from "../../src/core/outbox/index.ts";
import {
  appendHistory,
  History,
  HistoryStore,
  journalReader,
  readHistory,
} from "../../src/core/history/index.ts";
import { Engine, TicketDoc } from "../../src/core/router/index.ts";

it("journals atomically, paginates a fixed watermark, and survives SQLite reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-journal-"));
  async function open() {
    return Harness.open(
      await openNodeSqliteStorage(join(directory, "durable.sqlite")),
      { registry: createRegistry(), models: createModels() },
      context,
    );
  }
  let harness = await open();
  try {
    await harness.commit(async (tx) => {
      for (let index = 0; index < 120; index++) {
        await appendHistory(
          tx,
          {
            kind: "ticket-report",
            ticket: "k1",
            key: `r${index}`,
            agentRunId: 1,
            report: {
              state: "progress",
              summary: `Orion evidence ${index}`,
              at: index,
            },
          },
          index,
        );
      }
    }, context);
    await expect(
      harness.commit(async (tx) => {
        await appendHistory(tx, {
          kind: "transition",
          ticket: "k1",
          status: "ended",
        });
        throw new Error("interrupted transaction");
      }, context),
    ).rejects.toThrow("interrupted transaction");
    const first = await readHistory(harness, 0, 50, context);
    expect(first.items).toHaveLength(50);
    expect(first.watermark).toBe(120);
    expect(first.nextCursor).toBe(50);
    await harness.close(context);
    harness = await open();
    const second = await readHistory(harness, first.nextCursor, 500, context);
    expect(second.items).toHaveLength(70);
    expect(second.items[0]?.sequence).toBe(51);
    expect(second.items.at(-1)?.payload).toMatchObject({
      kind: "ticket-report",
      key: "r119",
    });
    expect(second.watermark).toBe(120);
    await expect(readHistory(harness, -1, 50, context)).rejects.toThrow(
      "out of range",
    );
    await expect(readHistory(harness, 0, 501, context)).rejects.toThrow(
      "out of range",
    );
  } finally {
    await harness.close(context);
    await rm(directory, { recursive: true, force: true });
  }
});

it("does not reuse Assignment identities after cache trimming", async () => {
  const registry = createRegistry();
  const harness = await Harness.open(
    new MemoryStorage(),
    { registry, models: createModels() },
    context,
  );
  const keys: string[] = [];
  const noSlot = new Error("full");
  const delivery = defineDelivery(() => ({
    send: async () => {},
    typing: async () => {},
  }));
  const engine = new Engine({
    harness: () => harness,
    channel: () => undefined,
    notifier: () => ({ send: async () => {}, typing: async () => {} }),
    delivery,
    agent: {
      launch: async (request) => {
        keys.push(request.key);
        return parseTaskId(1000 + keys.length);
      },
      isNoSlot: (error) => error === noSlot,
    },
  });
  registry.install(
    defineExtension({
      name: "journal-test",
      tasks: [engine.dispatchTask, delivery],
    }),
  );
  try {
    await engine.open(async () => {}, context);
    const id = await harness.commit(
      (tx) =>
        engine.startTicket(tx, {
          key: "start",
          source: "test",
          thread: "test:1",
          replyThread: "test:1",
          title: "Orion",
          content: "Investigate",
        }),
      context,
    );
    engine.schedulePump();
    await engine.idle();
    for (let count = 1; count <= 65; count++) {
      await harness.commit(
        (tx) =>
          engine.report(tx, {
            ticket: id,
            agentRunId: parseTaskId(1000 + count),
            key: `report:${count}`,
            state: "ready",
            text: `Result ${count}`,
          }),
        context,
      );
      await harness.commit(
        (tx) =>
          engine.messageTicket(tx, id, `Continue ${count}`, String(count)),
        context,
      );
      engine.schedulePump();
      await engine.idle();
    }
    expect(keys).toHaveLength(66);
    expect(new Set(keys).size).toBe(66);
    expect(keys.at(-1)).toBe(`${id}:66`);
    const ticket = await harness.snapshot(TicketDoc, id, context);
    expect(ticket?.assignments).toHaveLength(50);
    expect(ticket?.nextAssignment).toBe(67);
    await harness.commit(async (tx) => {
      await engine.follow(tx, id, "github:orion#42");
      await engine.unsubscribe(tx, id, "github:orion#42");
    }, context);
    const history = new History(
      new HistoryStore(new DatabaseSync(":memory:")),
      journalReader(() => harness),
    );
    await history.catchUp();
    async function kinds(ref: string): Promise<string[]> {
      const found: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await history.search({
          query: "",
          ref,
          limit: 50,
          ...(cursor ? { cursor } : {}),
        });
        found.push(...page.items.map((item) => item.kind));
        cursor = page.nextCursor;
      } while (cursor);
      return found;
    }
    expect(await kinds("thread:github:orion#42")).toEqual([
      "thread-membership",
      "thread-membership",
    ]);
    const ticketKinds = await kinds(`ticket:${id}`);
    expect(ticketKinds.filter((kind) => kind === "assignment")).toHaveLength(
      66,
    );
    expect(ticketKinds.filter((kind) => kind === "ticket-report")).toHaveLength(
      65,
    );
    expect(
      ticketKinds.filter((kind) => kind === "assignment-ended"),
    ).toHaveLength(65);
    expect(await kinds(`assignment:${id}:1`)).toEqual([
      "assignment",
      "ticket-report",
      "assignment-ended",
    ]);
    await history.close();
  } finally {
    await engine.close();
    await harness.close(context);
  }
});
