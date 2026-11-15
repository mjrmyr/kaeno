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
import {
  appendHistory,
  readHistory,
  readHistoryGraph,
  HistoryDoc,
  HistoryHead,
} from "../../src/core/router/index.ts";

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
    await harness.commit(async (tx) => {
      await engine.follow(tx, id, "github:orion#42");
      await engine.unsubscribe(tx, id, "github:orion#42");
    }, context);
    const membership = await readHistoryGraph(
      harness,
      "thread:github:orion#42",
      0,
      50,
      context,
    );
    expect(membership.items.map((event) => event.payload)).toMatchObject([
      { kind: "thread-membership", subscribed: true },
      { kind: "thread-membership", subscribed: false },
    ]);
    const firstGraph = await readHistoryGraph(
      harness,
      `ticket:${id}`,
      0,
      50,
      context,
    );
    const graphItems = [...firstGraph.items];
    let graphCursor = firstGraph.nextCursor;
    while (graphCursor < firstGraph.watermark) {
      const page = await readHistoryGraph(
        harness,
        `ticket:${id}`,
        graphCursor,
        50,
        context,
        firstGraph.watermark,
      );
      graphItems.push(...page.items);
      graphCursor = page.nextCursor;
    }
    expect(
      graphItems.filter((event) => event.payload.kind === "assignment"),
    ).toHaveLength(66);
    expect(
      graphItems.filter((event) => event.payload.kind === "ticket-report"),
    ).toHaveLength(65);
    expect(
      graphItems.filter((event) => event.payload.kind === "assignment-ended"),
    ).toHaveLength(65);
    const assignmentGraph = await readHistoryGraph(
      harness,
      `assignment:${id}:1`,
      0,
      20,
      context,
    );
    expect(assignmentGraph.items.map((event) => event.payload.kind)).toEqual([
      "assignment",
      "ticket-report",
      "assignment-ended",
    ]);
    expect(assignmentGraph.items[0]?.payload).toMatchObject({
      kind: "assignment",
      number: 1,
    });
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

it("resumes bounded retained backfill across SQLite reopen and concurrent appends", async () => {
  const { backfillHistory, HistoryBackfill } =
    await import("../../src/core/router/history.ts");
  const { RouterDoc, TriggerDoc, TicketDoc } =
    await import("../../src/core/router/model.ts");
  const directory = await mkdtemp(join(tmpdir(), "kaeno-backfill-"));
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
      const router = await tx.doc(RouterDoc);
      router.nextTrigger = 2;
      router.nextTicket = 2;
      const trigger = await tx.doc(TriggerDoc, "t1", {
        id: "t1",
        key: "old",
        source: "test",
        threads: ["thread:old"],
        actor: "owner",
        authority: "owner",
        content: "Orion",
        at: 1,
        mode: "explicit",
      });
      await tx.doc(TicketDoc, "k1", {
        id: "k1",
        title: "Orion",
        agent: "test",
        createdAt: 1,
        updatedAt: 2,
        origin: "t1",
        conversation: 1,
        ownThread: "thread:old",
        followed: [],
        replyThread: "thread:old",
        status: "ended",
        assignments: [{ number: 1, workId: 10, startedAt: 1, endedAt: 2 }],
        pending: [],
        systemWakes: 0,
        reports: [{ state: "ready", summary: "Retained result", at: 2 }],
      });
      // Simulate an already-published journal before receipt/graph support existed.
      await tx.doc(HistoryDoc, "1", {
        sequence: 1,
        at: 1,
        payload: { kind: "trigger", trigger },
      });
      (await tx.doc(HistoryHead)).next = 2;
    }, context);
    await harness.commit((tx) => backfillHistory(tx, 1), context);
    const pinned = await harness.snapshot(HistoryBackfill, context);
    expect(pinned).toMatchObject({
      watermark: 1,
      nextTrigger: 2,
      nextTicket: 2,
    });
    await expect(
      harness.commit(async (tx) => {
        await backfillHistory(tx, 2);
        throw new Error("interrupt");
      }, context),
    ).rejects.toThrow("interrupt");
    expect(await harness.snapshot(HistoryBackfill, context)).toEqual(pinned);
    await harness.close(context);
    harness = await open();
    await harness.commit(
      (tx) =>
        appendHistory(tx, {
          kind: "transition",
          ticket: "k2",
          status: "queued",
        }),
      context,
    );
    await harness.commit(async (tx) => {
      const ticket = await tx.doc(TicketDoc, "k1", null);
      const report = {
        state: "progress" as const,
        summary: "Concurrent retained append",
        at: 3,
      };
      ticket.reports.push(report);
      await appendHistory(tx, {
        kind: "ticket-report",
        ticket: "k1",
        key: "live:3",
        workId: 10,
        report,
      });
    }, context);
    for (let batch = 0; batch < 10; batch++) {
      await harness.commit((tx) => backfillHistory(tx, 1), context);
    }
    expect(await harness.snapshot(HistoryBackfill, context)).toMatchObject({
      phase: "complete",
    });
    const events = await readHistory(harness, 0, 100, context);
    expect(
      events.items.filter((event) => event.payload.kind === "trigger"),
    ).toHaveLength(1);
    expect(
      events.items.filter((event) => event.payload.kind === "ticket-report"),
    ).toHaveLength(2);
    expect(
      events.items.filter((event) => event.payload.kind === "assignment-ended"),
    ).toHaveLength(1);
    const concurrentReport = events.items.find(
      (event) =>
        event.payload.kind === "ticket-report" &&
        event.payload.key === "live:3",
    );
    expect(concurrentReport?.provenance).toBe("journal");
    const retainedReport = events.items.find(
      (event) =>
        event.payload.kind === "ticket-report" &&
        event.payload.key === "retained:2",
    );
    expect(retainedReport?.provenance).toBe("retained-backfill");
    const graph = await readHistoryGraph(
      harness,
      "thread:thread:old",
      0,
      1,
      context,
    );
    expect(graph.items[0]?.payload.kind).toBe("trigger");
    await harness.commit(
      (tx) =>
        appendHistory(tx, {
          kind: "thread-membership",
          ticket: "k1",
          thread: "thread:old",
          subscribed: false,
        }),
      context,
    );
    const remaining = await readHistoryGraph(
      harness,
      "thread:thread:old",
      graph.nextCursor,
      50,
      context,
      graph.watermark,
    );
    expect(
      remaining.items.every(
        (event) =>
          event.payload.kind !== "thread-membership" ||
          event.payload.subscribed,
      ),
    ).toBe(true);
    await harness.close(context);
    harness = await open();
    const reopened = await readHistoryGraph(
      harness,
      "thread:thread:old",
      0,
      50,
      context,
    );
    expect(reopened.watermark).toBe(graph.watermark + 1);
    await harness.commit((tx) => backfillHistory(tx), context);
    expect((await readHistory(harness, 0, 100, context)).watermark).toBe(
      events.watermark + 1,
    );
  } finally {
    await harness.close(context);
    await rm(directory, { recursive: true, force: true });
  }
});
