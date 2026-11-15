import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { getCurrentSystemPrompt, Type } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import {
  defineExtension,
  defineTool,
  MemoryStorage,
  type JsonObject,
  type TaskId,
} from "@earendil-works/pi-durable";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  type WorkEnvironment,
  type ChannelRoute,
} from "../../src/core/application/index.ts";
import type { ReportState } from "../../src/core/router/index.ts";
import { listWork, WorkScope } from "../../src/core/work/index.ts";
import {
  assignment,
  isRouterRequest,
  receive,
  replies,
  ROUTER_ASSISTANT_TOOLS,
  settle,
  sinceLastAnswer,
  startTicket,
  ticketConversation,
  ticketWhen,
} from "../mocks/router.ts";

const model = { provider: "faux", modelId: "faux-1" };
function call(name: string, args: JsonObject) {
  return answer([fauxToolCall(name, args)], { stopReason: "toolUse" });
}
function latch() {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, release: () => resolve() };
}
function environment(release: WorkEnvironment["release"]): WorkEnvironment {
  return {
    identity: "test:progress",
    cwd: "/workspace",
    ensure: async () => {},
    release,
    reconcile: async () => {},
    executionEnvironment: async () => undefined,
  };
}
async function fixture(options: {
  worker: FauxResponseFactory;
  replyOnQuestion?: boolean;
  router?: (batch: string) => ReturnType<typeof answer>;
  hold?: () => Promise<void>;
}) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const busy = latch();
  const entered = vi.fn<() => void>();
  const release = vi.fn<WorkEnvironment["release"]>();
  const routerBatches: string[] = [];
  const routerResults: string[] = [];
  const sent: { route: ChannelRoute; text: string; thread: string }[] = [];
  const hold = defineTool({
    name: "hold",
    description: "Keep WORK executing while it is inspected",
    parameters: Type.Object({}),
    execute: async () => {
      entered();
      await (options.hold ? options.hold() : busy.promise);
      return { content: [{ type: "text", text: "continue" }] };
    },
  });
  faux.setResponses(
    Array.from({ length: 100 }, () => async (...args) => {
      const [request] = args;
      if (!isRouterRequest(request)) {
        return options.worker(...args);
      }
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      if (last?.role === "toolResult") {
        routerResults.push(JSON.stringify(last.content));
        return answer("ok");
      }
      const batch = sinceLastAnswer(request);
      routerBatches.push(batch);
      if (options.router) {
        return options.router(batch);
      }
      return options.replyOnQuestion && batch.includes('state=\\"waiting\\"')
        ? call("message_ticket", {
            ticket: "k1",
            text: "Context answer: main",
            basis: "t1",
          })
        : answer("RESULT OBSERVED");
    }),
  );
  const core = await openKaeno({
    storage: new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    extensions: [{ durable: defineExtension({ name: "hold", tools: [hold] }) }],
    channels: [
      {
        delivery: {
          channel: "test",
          maxWords: 100,
          send: async (route, text, thread) => {
            sent.push({ route, text, thread });
          },
        },
      },
    ],
    work: {
      setup: {
        model,
        instructions: "WORKER",
        tools: ["message_parent", "report", "hold"],
      },
      tools: ["message_parent", "report", "hold"],
      environment: environment(release),
      maxDepth: 1,
      maxConcurrent: 2,
    },
  });
  let workId: TaskId | undefined;
  async function launch() {
    const ticket = await startTicket(core, {
      title: "Progress",
      content: "Work",
      key: "progress",
    });
    workId = await assignment(core, ticket);
  }
  async function record() {
    if (workId === undefined) {
      throw new Error("Not launched");
    }
    return core.harness.getTask(workId, context);
  }
  async function inspect() {
    const router = await core.router.routerConversation(context);
    const view = (await listWork(() => core.harness, router)).find(
      (value) => value.id === workId,
    );
    const scope = await core.harness.snapshot(
      WorkScope,
      await ticketConversation(core, "k1"),
      context,
    );
    return {
      status: view?.status,
      question: scope?.question?.text,
      progress: scope?.progress ?? undefined,
    };
  }
  return {
    core,
    launch,
    record,
    inspect,
    busy,
    entered,
    release,
    routerBatches,
    routerResults,
    sent,
  };
}

it("delivers nonblocking progress while WORK keeps running, then completes", async () => {
  let turn = 0;
  const lifecycle = await fixture({
    worker: async () => {
      turn++;
      if (turn === 1) {
        return call("message_parent", {
          kind: "progress",
          text: "publishing now",
        });
      }
      if (turn === 2) {
        return call("hold", {});
      }
      return answer("Published: https://example.test/pr/1");
    },
  });
  try {
    await lifecycle.launch();
    await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
    const progressed = await ticketWhen(lifecycle.core, "k1", (ticket) =>
      ticket.reports.some((report) => report.state === "progress"),
    );
    expect(progressed.reports).toMatchObject([
      { state: "progress", summary: "publishing now" },
    ]);
    expect(progressed.status).toBe("running");
    expect(await lifecycle.inspect()).toEqual({
      status: "running",
      question: undefined,
      progress: "publishing now",
    });
    expect(JSON.stringify((await lifecycle.record())?.state)).not.toContain(
      '"awaiting":"reply"',
    );
    await settle(lifecycle.core);
    expect(lifecycle.routerBatches).toEqual([]);
    lifecycle.busy.release();
    await vi.waitFor(async () =>
      expect((await lifecycle.record())?.state).toMatchObject({
        status: "terminal",
        outcome: {
          status: "completed",
          result: {
            status: "completed",
            text: "Published: https://example.test/pr/1",
          },
        },
      }),
    );
    await vi.waitFor(() => expect(lifecycle.routerBatches).toHaveLength(1));
    expect(lifecycle.routerBatches[0]).toContain('state=\\"ready\\"');
    expect(lifecycle.routerBatches[0]).toContain("publishing now");
    const done = await ticketWhen(
      lifecycle.core,
      "k1",
      (ticket) => ticket.status === "idle",
    );
    expect(done.reports.map((report) => report.state)).toEqual([
      "progress",
      "ready",
    ]);
    expect(lifecycle.release).toHaveBeenCalledOnce();
  } finally {
    lifecycle.busy.release();
    await lifecycle.core.close();
  }
});

it.each([
  { ask: "message_parent", kind: "question" },
  { ask: "message_parent", kind: undefined },
  { ask: "report", kind: "waiting" },
])(
  "resumes questions from the owner's message ($ask $kind)",
  async ({ ask, kind }) => {
    let turn = 0;
    const answers: string[] = [];
    const lifecycle = await fixture({
      worker: async (request) => {
        turn++;
        if (turn === 1) {
          const text = "Which branch should I publish?";
          return ask === "report"
            ? call("report", { state: "waiting", text })
            : call("message_parent", { ...(kind ? { kind } : {}), text });
        }
        if (turn === 2) {
          answers.push(JSON.stringify(request.messages.at(-1)));
          return call("hold", {});
        }
        return answer("Verified final result");
      },
    });
    try {
      await lifecycle.launch();
      await vi.waitFor(async () =>
        expect((await lifecycle.record())?.state).toMatchObject({
          checkpoint: { awaiting: "reply" },
        }),
      );
      expect(await lifecycle.inspect()).toMatchObject({
        status: "awaiting-reply",
        question: "Which branch should I publish?",
      });
      const asked = await lifecycle.core.router.ticket("k1", context);
      expect(asked.reports.at(-1)).toMatchObject({
        state: "waiting",
        summary: "Which branch should I publish?",
      });
      expect(turn).toBe(1);
      expect(
        (
          await receive(lifecycle.core, "User answer: main", {
            thread: "test:ticket:progress",
          })
        ).path,
      ).toBe("tickets");
      await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
      expect(answers[0]).toContain("User answer: main");
      expect(await lifecycle.inspect()).toMatchObject({ status: "running" });
      lifecycle.busy.release();
      await vi.waitFor(async () =>
        expect((await lifecycle.record())?.state).toMatchObject({
          status: "terminal",
          outcome: { result: { text: "Verified final result" } },
        }),
      );
      const done = await ticketWhen(
        lifecycle.core,
        "k1",
        (ticket) => ticket.status === "idle",
      );
      expect(done.assignments).toHaveLength(1);
    } finally {
      lifecycle.busy.release();
      await lifecycle.core.close();
    }
  },
);

it("refuses to let the router answer a worker's question without the owner's message", async () => {
  let turns = 0;
  const lifecycle = await fixture({
    replyOnQuestion: true,
    worker: async () => {
      turns++;
      return call("report", {
        state: "waiting",
        text: "Which branch should I publish?",
      });
    },
  });
  try {
    await lifecycle.launch();
    await vi.waitFor(() =>
      expect(lifecycle.routerResults.join("")).toContain(
        "not one of the events in front of you",
      ),
    );
    expect(await lifecycle.inspect()).toMatchObject({
      status: "awaiting-reply",
      question: "Which branch should I publish?",
    });
    expect(turns).toBe(1);
  } finally {
    lifecycle.busy.release();
    await lifecycle.core.close();
  }
});

it("routes child progress to its WORK parent without stopping the child", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const gate = latch();
  let childTurns = 0;
  const received: string[] = [];
  const hold = defineTool({
    name: "hold",
    description: "Hold child",
    parameters: Type.Object({}),
    execute: async () => {
      await gate.promise;
      return { content: [{ type: "text", text: "continue" }] };
    },
  });
  faux.setResponses(
    Array.from({ length: 60 }, () => async (request) => {
      const system = getCurrentSystemPrompt(request.messages);
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      const content = JSON.stringify(last?.content);
      if (isRouterRequest(request)) {
        return answer("ACK");
      }
      if (!system.includes("generic child workers")) {
        if (++childTurns === 1) {
          return call("message_parent", {
            kind: "progress",
            text: "publishing child output",
          });
        }
        if (childTurns === 2) {
          return call("hold", {});
        }
        return answer("Published child output");
      }
      if (system.includes("PARENT PROFILE")) {
        if (last?.role === "user" && content.includes("Coordinate")) {
          return call("start_work", {
            title: "Child",
            brief: "Work",
          });
        }
        if (last?.role === "user" && content.includes("progress (not a")) {
          received.push(content);
        }
        return answer(
          content.includes("finished")
            ? "Verified parent report"
            : "Waiting for child",
        );
      }
      return answer("ACK");
    }),
  );
  const core = await openKaeno({
    storage: new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    extensions: [{ durable: defineExtension({ name: "hold", tools: [hold] }) }],
    work: {
      setup: {
        model,
        instructions: "PARENT PROFILE",
        tools: ["start_work", "message_parent", "hold"],
      },
      tools: ["start_work", "message_parent", "hold"],
      maxDepth: 2,
      maxConcurrent: 3,
    },
  });
  try {
    await startTicket(core, {
      title: "Parent",
      content: "Coordinate",
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(childTurns).toBe(2);
    const records = await core.harness.commit(
      (tx) => tx.scanTasks({ kind: "kaeno.work" }, 10),
      context,
    );
    const child = records.items.find((record) =>
      JSON.stringify(record.input).includes('"depth":2'),
    );
    expect(child?.state).toMatchObject({ checkpoint: { phase: "supervise" } });
    expect(JSON.stringify(child?.state)).not.toContain('"awaiting":"reply"');
    gate.release();
    await vi.waitFor(async () => {
      const all = await core.harness.commit(
        (tx) => tx.scanTasks({ kind: "kaeno.work" }, 10),
        context,
      );
      expect(
        all.items.every((record) => record.state.status === "terminal"),
      ).toBe(true);
    });
  } finally {
    gate.release();
    await core.close();
  }
});

it.each(
  ["router-forwarded", "router-attached", "direct-thread"].flatMap((path) =>
    [false, true].map((followUp) => ({ path, followUp })),
  ),
)(
  "delivers progress after a $path owner message, with followUp=$followUp, while WORK keeps running",
  async ({ path, followUp }) => {
    let turn = 0;
    let ownerTrigger = "";
    const delivered: string[] = [];
    const initialStep = latch();
    const continuingStep = latch();
    let holds = 0;
    const lifecycle = await fixture({
      hold: () =>
        ++holds === 1 ? initialStep.promise : continuingStep.promise,
      // Deliberately never relay reports: delivery must not depend on a model turn.
      router: (batch) => {
        if (batch.includes("How many workers?")) {
          return path === "router-attached"
            ? call("route", {
                items: [
                  { trigger: ownerTrigger, kind: "attach", ticket: "k1" },
                ],
              })
            : call("message_ticket", {
                ticket: "k1",
                text: "How many workers?",
                basis: ownerTrigger,
              });
        }
        return answer("ACK");
      },
      worker: async (request) => {
        turn++;
        if (turn === 1) {
          return call("hold", {});
        }
        if (turn === 2) {
          delivered.push(JSON.stringify(request.messages));
          return call("report", {
            state: "progress",
            text: Array(101).fill("word").join(" "),
          });
        }
        if (turn === 3) {
          expect(JSON.stringify(request.messages.at(-1))).toContain(
            "limited to 100 words",
          );
          return call("report", {
            state: "progress",
            text: "Three workers, one testing and two implementing.",
            followUp,
          });
        }
        if (turn === 4) {
          return call("report", {
            state: "progress",
            text: "Still implementing",
          });
        }
        if (turn === 5) {
          return call("hold", {});
        }
        return answer("Done");
      },
    });
    try {
      await lifecycle.launch();
      await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
      expect(await lifecycle.inspect()).toMatchObject({ status: "running" });
      // receive enqueues dispatch after commit; hold the expected next ID before it runs.
      ownerTrigger = "t2";
      const thread =
        path === "direct-thread" ? "test:ticket:progress" : "test:chat";
      const ownerRoute = {
        channel: "test",
        address: "owner-chat",
        replyTo: "question-message",
      };
      const received = await lifecycle.core.harness.commit(
        (tx) =>
          lifecycle.core.router.receive(tx, {
            key: "owner-question",
            source: "test",
            threads: [thread],
            actor: "owner",
            authority: "owner",
            content: "How many workers?",
            requestId: "owner-question",
            route: ownerRoute,
          }),
        context,
      );
      expect(received.id).toBe(ownerTrigger);
      await vi.waitFor(async () =>
        expect(
          (await lifecycle.core.router.ticket("k1", context)).owed,
        ).toEqual([expect.objectContaining({ trigger: ownerTrigger })]),
      );
      initialStep.release();
      await vi.waitFor(() =>
        expect(lifecycle.entered).toHaveBeenCalledTimes(2),
      );
      await vi.waitFor(async () =>
        expect(await replies(lifecycle.core, thread)).toEqual([
          expect.objectContaining({
            text: "Three workers, one testing and two implementing.",
            requestId: "owner-question",
          }),
          ...(followUp
            ? [expect.objectContaining({ text: "Still implementing" })]
            : []),
        ]),
      );
      await vi.waitFor(() =>
        expect(lifecycle.sent).toEqual([
          {
            route: ownerRoute,
            text: "Three workers, one testing and two implementing.",
            thread,
          },
          ...(followUp
            ? [{ route: ownerRoute, text: "Still implementing", thread }]
            : []),
        ]),
      );
      expect(delivered[0]).toContain("your next report answers this message");
      const ticket = await lifecycle.core.router.ticket("k1", context);
      expect(ticket.status).toBe("running");
      expect(ticket.reports.slice(-2)).toEqual([
        expect.objectContaining({
          state: "progress",
          summary: "Three workers, one testing and two implementing.",
          answerTo: ownerTrigger,
        }),
        followUp
          ? expect.objectContaining({ answerTo: ownerTrigger })
          : expect.not.objectContaining({ answerTo: expect.anything() }),
      ]);
      expect(lifecycle.sent).toHaveLength(followUp ? 2 : 1);
      expect(ticket.followUp).toBeUndefined();
      expect(await lifecycle.inspect()).toMatchObject({ status: "running" });
      expect(ticket.owed).toEqual([]);
    } finally {
      initialStep.release();
      continuingStep.release();
      lifecycle.busy.release();
      await lifecycle.core.close();
    }
  },
);

it("answers only messages the worker has seen and never ends silently while one is owed", async () => {
  const lifecycle = await fixture({ worker: async () => call("hold", {}) });
  try {
    await lifecycle.launch();
    await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
    const workId = await assignment(lifecycle.core, "k1");
    const thread = "test:ticket:progress";
    const first = await receive(lifecycle.core, "First question", { thread });
    const second = await receive(lifecycle.core, "Second question", {
      thread,
    });
    async function owed() {
      return (await lifecycle.core.router.ticket("k1", context)).owed.map(
        (input) => input.trigger,
      );
    }
    function report(state: ReportState, text: string, key: string) {
      return lifecycle.core.harness.commit(
        (tx) =>
          lifecycle.core.router.report(tx, {
            ticket: "k1",
            workId,
            key,
            state,
            text,
          }),
        context,
      );
    }
    expect(await owed()).toEqual([first.id, second.id]);
    await report("progress", "Written before the worker saw them", "unseen");
    await settle(lifecycle.core);
    expect(await replies(lifecycle.core, thread)).toEqual([]);
    expect(await owed()).toEqual([first.id, second.id]);
    await report("dropped", "Nothing left to do", "dropped-while-owed");
    await settle(lifecycle.core);
    expect(
      lifecycle.routerBatches.filter((batch) =>
        batch.includes("Nothing left to do"),
      ),
    ).toHaveLength(1);
    expect(await owed()).toEqual([]);
    for (const id of [first.id, second.id]) {
      expect(
        (await lifecycle.core.router.trigger(id, context)).disposition
          ?.answered,
      ).toBeDefined();
    }
  } finally {
    lifecycle.busy.release();
    await lifecycle.core.close();
  }
});

it("delivers promised follow-through, allows renewal, then returns to silent progress", async () => {
  let turn = 0;
  const lifecycle = await fixture({
    // No router relay: all progress delivery must go through the durable outbox.
    worker: async () => {
      turn++;
      if (turn === 1) {
        return call("report", {
          state: "progress",
          followUp: true,
          text: "Four failed and two paused. I am checking the surviving work.",
        });
      }
      if (turn === 2) {
        return call("report", {
          state: "progress",
          followUp: true,
          text: "Two trees resumed. I am checking the remaining workers.",
        });
      }
      if (turn === 3) {
        return call("report", {
          state: "progress",
          text: "Recovery verified: two resumed, four terminal workers cannot restart.",
        });
      }
      if (turn === 4) {
        return call("report", {
          state: "progress",
          text: "Internal bookkeeping",
        });
      }
      return call("hold", {});
    },
  });
  try {
    // Like a routine: a synthetic origin thread without a route, but the
    // ticket has a real owner replyThread. Never deliver to the origin blindly.
    const ownerRoute = { channel: "test", address: "owner-chat" };
    await lifecycle.core.harness.commit(
      (tx) =>
        lifecycle.core.router.receive(tx, {
          key: "owner-channel",
          source: "test",
          threads: ["test:chat"],
          actor: "owner",
          authority: "owner",
          content: "hello",
          route: ownerRoute,
        }),
      context,
    );
    await lifecycle.launch();
    await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
    await vi.waitFor(async () =>
      expect(
        (await replies(lifecycle.core, "test:chat"))
          .filter((reply) => reply.ticket === "k1")
          .map((reply) => reply.text),
      ).toEqual([
        "Four failed and two paused. I am checking the surviving work.",
        "Two trees resumed. I am checking the remaining workers.",
        "Recovery verified: two resumed, four terminal workers cannot restart.",
      ]),
    );
    await vi.waitFor(() =>
      expect(
        lifecycle.sent.filter(
          (delivery) => delivery.text !== "RESULT OBSERVED",
        ),
      ).toEqual([
        {
          route: ownerRoute,
          thread: "test:chat",
          text: "Four failed and two paused. I am checking the surviving work.",
        },
        {
          route: ownerRoute,
          thread: "test:chat",
          text: "Two trees resumed. I am checking the remaining workers.",
        },
        {
          route: ownerRoute,
          thread: "test:chat",
          text: "Recovery verified: two resumed, four terminal workers cannot restart.",
        },
      ]),
    );
    expect(await replies(lifecycle.core, "test:ticket:progress")).toEqual([]);
    const ticket = await lifecycle.core.router.ticket("k1", context);
    expect(ticket.owed).toEqual([]);
    expect(ticket.followUp).toBeUndefined();
    expect(ticket.reports.slice(0, 3).map((report) => report.answerTo)).toEqual(
      ["k1", "k1", "k1"],
    );
    expect(ticket.reports.at(-1)?.answerTo).toBeUndefined();
    expect(await lifecycle.inspect()).toMatchObject({ status: "running" });
  } finally {
    lifecycle.busy.release();
    await lifecycle.core.close();
  }
});

it.each(["quiet", "dropped", "ready", "failed"] as const)(
  "does not suppress %s while a follow-up is promised",
  async (state) => {
    const lifecycle = await fixture({ worker: async () => call("hold", {}) });
    try {
      await lifecycle.launch();
      await vi.waitFor(() => expect(lifecycle.entered).toHaveBeenCalledOnce());
      const workId = await assignment(lifecycle.core, "k1");
      await lifecycle.core.harness.commit(async (tx) => {
        await lifecycle.core.router.report(tx, {
          ticket: "k1",
          workId,
          key: "promise",
          state: "progress",
          text: "I will check and report back.",
          followUp: true,
        });
      }, context);
      expect((await lifecycle.core.router.ticket("k1", context)).followUp).toBe(
        "k1",
      );
      await lifecycle.core.harness.commit(
        (tx) =>
          lifecycle.core.router.report(tx, {
            ticket: "k1",
            workId,
            key: "follow-through",
            state,
            text: "The recovery investigation is complete.",
          }),
        context,
      );
      await vi.waitFor(() =>
        expect(
          lifecycle.routerBatches.filter((batch) =>
            batch.includes("The recovery investigation is complete."),
          ),
        ).toHaveLength(1),
      );
      expect(
        (await lifecycle.core.router.ticket("k1", context)).followUp,
      ).toBeUndefined();
      expect(
        (await lifecycle.core.router.ticket("k1", context)).reports.at(-1)
          ?.state,
      ).toBe(state === "quiet" ? "ready" : state);
    } finally {
      lifecycle.busy.release();
      await lifecycle.core.close();
    }
  },
);
