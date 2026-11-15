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
import { expect, it } from "vitest";
import { appendHistory, readHistory } from "../../src/core/router/index.ts";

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
            workId: 1,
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
    expect(first.coverage).toBe("journal-since-cutover");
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

it("does not reuse Assignment identities after cache trimming or drop queued inputs", async () => {
  const { Engine, TicketDoc } = await import("../../src/core/router/index.ts");
  const { defineDelivery } = await import("../../src/core/outbox/index.ts");
  const { parseTaskId } = await import("../../src/core/durable/index.ts");
  const registry = createRegistry();
  const harness = await Harness.open(
    new MemoryStorage(),
    { registry, models: createModels() },
    context,
  );
  const keys: string[] = [];
  let allow = true;
  let broken = false;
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
    work: {
      launch: async (request) => {
        if (broken) {
          throw new Error("configuration unavailable");
        }
        if (!allow) {
          throw noSlot;
        }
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
            workId: parseTaskId(1000 + count),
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
    allow = false;
    await harness.commit(
      (tx) =>
        engine.report(tx, {
          ticket: id,
          workId: parseTaskId(1066),
          key: "last",
          state: "ready",
          text: "Done",
        }),
      context,
    );
    await harness.commit(async (tx) => {
      for (let count = 0; count < 1000; count++) {
        await engine.messageTicket(
          tx,
          id,
          `Queued ${count}`,
          `pending:${count}`,
        );
      }
    }, context);
    engine.schedulePump();
    await engine.idle();
    const queued = await harness.snapshot(TicketDoc, id, context);
    expect(queued?.pending).toHaveLength(1000);
    expect(queued?.pending[0]?.id).toBe("m:pending:0");
    expect(queued?.pending.at(-1)?.id).toBe("m:pending:999");
    broken = true;
    allow = true;
    engine.schedulePump();
    await engine.idle();
    const failed = await harness.snapshot(TicketDoc, id, context);
    expect(failed?.status).toBe("idle");
    expect(failed?.pending).toHaveLength(1000);
    expect(failed?.reports.at(-1)?.summary).toContain(
      "configuration unavailable",
    );
  } finally {
    await engine.close();
    await harness.close(context);
  }
});
