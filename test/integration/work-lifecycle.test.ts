import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { getCurrentSystemPrompt, Type } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  defineExtension,
  defineTool,
  MemoryStorage,
  LiveDoc,
  type TaskId,
  type Storage,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  type WorkEnvironment,
} from "../../src/core/application/index.ts";
import { ApiServer } from "../../src/channels/api/index.ts";
import { parseConversationId } from "../../src/core/durable/index.ts";
import { WorkScope, type WorkActivity } from "../../src/core/work/index.ts";
import {
  isRouterRequest,
  replies,
  ROUTER_ASSISTANT_TOOLS,
  sinceLastAnswer,
  startTicket,
} from "../mocks/router.ts";

async function fixture(
  mode: "final" | "paused" | "busy" | "tree" | "tree-busy",
  observerThrows = false,
  cleanupGate?: Promise<void>,
  storage?: Storage,
  suspend?: WorkEnvironment["suspend"],
  activity?: WorkActivity,
) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const model = { provider: "faux", modelId: "faux-1" };
  const errors: unknown[] = [];
  let lost: string | undefined;
  let transportError = false;
  let workId: TaskId | undefined;
  const workIds: TaskId[] = [];
  let toolStarted = false;
  let toolStopped = false;
  const release = vi
    .fn<WorkEnvironment["release"]>()
    .mockImplementation(async () => {
      await cleanupGate;
      throw new Error("DELETE forbidden");
    });
  const reconcile = vi
    .fn<WorkEnvironment["reconcile"]>()
    .mockResolvedValue(undefined);
  const check = vi
    .fn<NonNullable<WorkEnvironment["check"]>>()
    .mockImplementation(async (work) => {
      if (transportError) {
        throw new Error("health API unavailable");
      }
      return work.workId === workId ? lost : undefined;
    });
  const block = defineTool({
    name: "block",
    description: "Wait until cancelled",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_input, _api, ctx) => {
      toolStarted = true;
      try {
        await new Promise<void>((_resolve, reject) => {
          const signal = ctx.abortSignal;
          if (!signal) {
            throw new Error("Missing tool cancellation signal");
          }
          signal.throwIfAborted();
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      } finally {
        toolStopped = true;
      }
      return { content: [{ type: "text", text: "stopped" }] };
    },
  });
  faux.setResponses(
    Array.from({ length: 80 }, () => async (request) => {
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      if (isRouterRequest(request)) {
        if (last?.role === "toolResult") {
          return fauxAssistantMessage("ok");
        }
        return /state=\\"(ready|failed)\\"/.test(sinceLastAnswer(request))
          ? fauxAssistantMessage(
              [fauxToolCall("reply", { to: "k1", text: "FINAL DELIVERED" })],
              { stopReason: "toolUse" },
            )
          : fauxAssistantMessage("ACK");
      }
      if (
        getCurrentSystemPrompt(request.messages).includes("You are Kaeno WORK")
      ) {
        if (mode === "final") {
          return fauxAssistantMessage("VERIFIED FINAL REPORT");
        }
        if (
          (mode === "tree" || mode === "tree-busy") &&
          getCurrentSystemPrompt(request.messages).includes(
            "generic child workers",
          )
        ) {
          const started = request.messages.some(
            (message) =>
              message.role === "toolResult" &&
              message.toolName === "start_work",
          );
          if (started) {
            if (mode === "tree-busy") {
              return fauxAssistantMessage([fauxToolCall("block", {})], {
                stopReason: "toolUse",
              });
            }
            return fauxAssistantMessage("Waiting for child");
          }
          return fauxAssistantMessage(
            [
              fauxToolCall("start_work", {
                title: "Child",
                brief: "Ask a question",
              }),
            ],
            { stopReason: "toolUse" },
          );
        }
        return fauxAssistantMessage(
          [
            fauxToolCall(
              mode === "paused" ? "message_parent" : "block",
              mode === "paused" ? { text: "Which option?" } : {},
            ),
          ],
          { stopReason: "toolUse" },
        );
      }
      throw new Error("Unexpected model request");
    }),
  );
  const core = await openKaeno({
    storage: storage ?? new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    extensions: [
      { durable: defineExtension({ name: "lifecycle-test", tools: [block] }) },
    ],
    work: {
      setup: {
        model,
        instructions: "WORKER",
        tools: ["message_parent", "block", "start_work"],
      },
      tools: ["message_parent", "block", "start_work"],
      maxConcurrent: 3,
      activity,
      environment: {
        identity: "test:lifecycle",
        cwd: "/workspace",
        ensure: async (work) => {
          workId ??= work.workId;
          if (!workIds.includes(work.workId)) {
            workIds.push(work.workId);
          }
        },
        check,
        suspend,
        release,
        reconcile,
        executionEnvironment: async () => undefined,
      },
    },
    onReport: (error) => {
      errors.push(error);
      if (observerThrows) {
        throw new Error("observer failed");
      }
    },
  });
  await startTicket(core, {
    title: "Work",
    content: "Do work",
    key: "lifecycle",
  });
  async function id() {
    await vi.waitFor(() => expect(workId).toBeDefined());
    if (workId === undefined) {
      throw new Error("Missing work");
    }
    return workId;
  }
  if (!core.work) {
    throw new Error("Missing Work");
  }
  return {
    core,
    work: core.work,
    delivered: async () =>
      (await replies(core)).filter((reply) => reply.text === "FINAL DELIVERED"),
    release,
    reconcile,
    check,
    errors,
    id,
    lose: () => {
      lost = "sandbox Failed (DeadlineExceeded)";
    },
    transport: (value: boolean) => {
      transportError = value;
    },
    workIds,
    toolStarted: () => toolStarted,
    toolStopped: () => toolStopped,
  };
}

it.each([false, true])(
  "delivers a final report exactly once despite cleanup failure (observer throws: %s)",
  async (observerThrows) => {
    const rig = await fixture("final", observerThrows);
    try {
      const id = await rig.id();
      const outcome = await rig.core.harness.waitForTask(id, context);
      expect(JSON.stringify(outcome)).toContain("VERIFIED FINAL REPORT");
      await vi.waitFor(() => {
        expect(rig.release).toHaveBeenCalledTimes(1);
        expect(String(rig.errors[0])).toContain("cleanup deferred");
      });
      await vi.waitFor(async () => {
        expect(await rig.delivered()).toHaveLength(1);
      });
    } finally {
      await rig.core.close();
    }
  },
);

it("finishes cancellation despite resource cleanup failure", async () => {
  const rig = await fixture("paused");
  try {
    const id = await rig.id();
    await vi.waitFor(async () => {
      expect(
        JSON.stringify((await rig.core.harness.getTask(id, context))?.state),
      ).toContain('"awaiting":"reply"');
    });
    await rig.core.harness.abortTask(id, context);
    expect(
      JSON.stringify(await rig.core.harness.waitForTask(id, context)),
    ).toContain("aborted");
    await vi.waitFor(() => {
      expect(rig.release).toHaveBeenCalledTimes(1);
      expect(String(rig.errors[0])).toContain("cleanup deferred");
    });
  } finally {
    await rig.core.close();
  }
});

it.each(["paused", "busy"] as const)(
  "settles sandbox loss and aborts an active conversation while %s",
  async (mode) => {
    const rig = await fixture(mode);
    try {
      const id = await rig.id();
      await vi.waitFor(async () => {
        if (mode === "busy") {
          expect(rig.toolStarted()).toBe(true);
        } else {
          expect(
            JSON.stringify(
              (await rig.core.harness.getTask(id, context))?.state,
            ),
          ).toContain('"awaiting":"reply"');
        }
      });
      rig.lose();
      await vi.waitFor(
        async () => {
          const record = await rig.core.harness.getTask(id, context);
          expect(record?.state.status).toBe("terminal");
          expect(JSON.stringify(record?.state)).toContain("DeadlineExceeded");
          expect(JSON.stringify(record?.state)).toContain('"status":"failed"');
        },
        { timeout: 7000 },
      );
      if (mode === "busy") {
        expect(rig.toolStopped()).toBe(true);
      }
      expect(rig.release).toHaveBeenCalledTimes(1);
      await vi.waitFor(async () => {
        expect(await rig.delivered()).toHaveLength(1);
      });
    } finally {
      await rig.core.close();
    }
  },
);

it("retries transient health errors without failing paused work; shutdown cancels the monitor", async () => {
  const rig = await fixture("paused");
  const id = await rig.id();
  try {
    await vi.waitFor(async () => {
      expect(
        JSON.stringify((await rig.core.harness.getTask(id, context))?.state),
      ).toContain('"awaiting":"reply"');
    });
    rig.transport(true);
    await vi.waitFor(
      () =>
        expect(
          rig.errors.some((error) =>
            String(error).includes("health API unavailable"),
          ),
        ).toBe(true),
      { timeout: 7000 },
    );
    expect((await rig.core.harness.getTask(id, context))?.state.status).toBe(
      "running",
    );
    rig.transport(false);
    const checks = rig.check.mock.calls.length;
    await vi.waitFor(
      () => expect(rig.check.mock.calls.length).toBeGreaterThan(checks),
      { timeout: 7000 },
    );
    expect((await rig.core.harness.getTask(id, context))?.state.status).toBe(
      "running",
    );
  } finally {
    await rig.core.close();
  }
  expect(rig.release).not.toHaveBeenCalled();
  const checks = rig.check.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(rig.check).toHaveBeenCalledTimes(checks);
});

it("settles descendants before reporting parent sandbox loss even when every release fails", async () => {
  const rig = await fixture("tree");
  try {
    const root = await rig.id();
    await vi.waitFor(async () => {
      expect(rig.workIds).toHaveLength(2);
      expect(rig.toolStarted()).toBe(true);
      expect(
        JSON.stringify((await rig.core.harness.getTask(root, context))?.state),
      ).toContain('"awaiting":"children"');
    });
    rig.lose();
    await vi.waitFor(
      async () => {
        for (const id of rig.workIds) {
          expect(
            (await rig.core.harness.getTask(id, context))?.state.status,
          ).toBe("terminal");
        }
      },
      { timeout: 7000 },
    );
    expect(
      JSON.stringify((await rig.core.harness.getTask(root, context))?.state),
    ).toContain("DeadlineExceeded");
    const child = rig.workIds.find((id) => id !== root);
    if (child === undefined) {
      throw new Error("Missing child");
    }
    expect(
      JSON.stringify((await rig.core.harness.getTask(child, context))?.state),
    ).toContain("aborted");
    expect(rig.toolStopped()).toBe(true);
    expect(rig.release).toHaveBeenCalledTimes(2);
    await vi.waitFor(async () => {
      expect(await rig.delivered()).toHaveLength(1);
    });
  } finally {
    await rig.core.close();
  }
});

it("commits and delivers the report before a stuck cleanup backend returns", async () => {
  const gate = Promise.withResolvers<void>();
  const rig = await fixture("final", false, gate.promise);
  try {
    const id = await rig.id();
    expect(
      JSON.stringify(await rig.core.harness.waitForTask(id, context)),
    ).toContain("VERIFIED FINAL REPORT");
    await vi.waitFor(async () => {
      expect(rig.release).toHaveBeenCalledTimes(1);
      expect(await rig.delivered()).toHaveLength(1);
    });
    expect(rig.errors).toHaveLength(0);
  } finally {
    gate.resolve();
    await rig.core.close();
  }
});

it("does not duplicate an already committed final report after SQLite reopen with cleanup pending", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-report-cleanup-"));
  const database = join(directory, "db.sqlite");
  try {
    const first = await fixture(
      "final",
      false,
      undefined,
      await openNodeSqliteStorage(database),
    );
    try {
      await first.core.harness.waitForTask(await first.id(), context);
      await vi.waitFor(async () => {
        expect(
          first.errors.some((error) =>
            String(error).includes("cleanup deferred"),
          ),
        ).toBe(true);
        expect(await first.delivered()).toHaveLength(1);
      });
    } finally {
      await first.core.close();
    }
    const reopened = await fixture(
      "final",
      false,
      undefined,
      await openNodeSqliteStorage(database),
    );
    try {
      expect(reopened.release).not.toHaveBeenCalled();
      expect(await reopened.delivered()).toHaveLength(1);
    } finally {
      await reopened.core.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("commits cancellation before a stuck cleanup backend returns", async () => {
  const gate = Promise.withResolvers<void>();
  const rig = await fixture("paused", false, gate.promise);
  try {
    const id = await rig.id();
    await vi.waitFor(async () => {
      expect(
        JSON.stringify((await rig.core.harness.getTask(id, context))?.state),
      ).toContain('"awaiting":"reply"');
    });
    await rig.core.harness.abortTask(id, context);
    expect(
      JSON.stringify(await rig.core.harness.waitForTask(id, context)),
    ).toContain("aborted");
    await vi.waitFor(() => expect(rig.release).toHaveBeenCalledTimes(1));
    expect(rig.errors).toHaveLength(0);
  } finally {
    gate.resolve();
    await rig.core.close();
  }
});

it("holds the interruption latch through failed and held strict suspend, then permits only explicit resume", async () => {
  const gate = Promise.withResolvers<void>();
  let fail = true;
  const suspend = vi
    .fn<NonNullable<WorkEnvironment["suspend"]>>()
    .mockImplementation(async () => {
      if (fail) {
        throw new Error("backend still running");
      }
      await gate.promise;
    });
  const rig = await fixture("busy", false, undefined, undefined, suspend);
  try {
    await rig.id();
    await vi.waitFor(() => expect(rig.toolStarted()).toBe(true));
    const ticket = await rig.core.router.ticket("k1", context);
    const conversation = parseConversationId(ticket.conversation);
    const live = await rig.core.harness.snapshot(
      LiveDoc,
      conversation,
      context,
    );
    const assignment = ticket.assignments.at(-1);
    if (assignment?.number === undefined || !live?.run) {
      throw new Error("Missing live Assignment");
    }
    const request = {
      operationId: "interrupt:held",
      incident: "incident:held",
      ticket: "k1",
      assignment: assignment.number,
      expectedRevision: ticket.executionRevision ?? 0,
      expectedRun: live.run.taskId,
    };
    expect(
      (
        await rig.core.router.supervisionInterrupt(
          { ...request, operationId: "disabled" },
          false,
          context,
        )
      ).status,
    ).toBe("not-authorized");
    const receipt = await rig.core.router.supervisionInterrupt(
      request,
      true,
      context,
    );
    expect(receipt.status).toBe("accepted");
    expect(
      await rig.core.router.supervisionInterrupt(request, true, context),
    ).toEqual(receipt);
    await vi.waitFor(() => expect(suspend).toHaveBeenCalled());
    await vi.waitFor(() => expect(rig.toolStopped()).toBe(true));
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(false);
    expect(
      (await rig.core.harness.snapshot(WorkScope, conversation, context))
        ?.interruption?.quiesced,
    ).toBe(false);
    expect(rig.release).not.toHaveBeenCalled();
    expect(rig.workIds).toHaveLength(1);
    // Independent confirmation survives the SDK retiring a failed abort.
    fail = false;
    const confirmation = rig.work.confirmInterruption(
      conversation,
      await rig.id(),
      context,
    );
    await vi.waitFor(() =>
      expect(suspend.mock.calls.length).toBeGreaterThan(1),
    );
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(false);
    gate.resolve();
    await confirmation;
    await vi.waitFor(async () =>
      expect(
        (await rig.core.harness.snapshot(WorkScope, conversation, context))
          ?.interruption?.quiesced,
      ).toBe(true),
    );
    expect(rig.release).not.toHaveBeenCalled();
    expect(rig.workIds).toHaveLength(1);
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(true);
    await vi.waitFor(() => expect(rig.workIds).toHaveLength(2));
    expect(
      await rig.core.router.supervisionInterrupt(request, true, context),
    ).toEqual(receipt);
  } finally {
    gate.resolve();
    await rig.core.close();
  }
});

it("keeps unrelated admission live while an interrupted backend is held, including deadline and router reopen", async () => {
  const gate = Promise.withResolvers<void>();
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  const suspend = vi
    .fn<NonNullable<WorkEnvironment["suspend"]>>()
    .mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        throw new Error("first strict suspend failed");
      }
      active++;
      maxActive = Math.max(maxActive, active);
      try {
        await gate.promise;
      } finally {
        active--;
      }
    });
  const rig = await fixture("busy", false, undefined, undefined, suspend);
  try {
    const root = await rig.id();
    await vi.waitFor(() => expect(rig.toolStarted()).toBe(true));
    const ticket = await rig.core.router.ticket("k1", context);
    const conversation = parseConversationId(ticket.conversation);
    const live = await rig.core.harness.snapshot(
      LiveDoc,
      conversation,
      context,
    );
    const assignment = ticket.assignments.at(-1)?.number;
    if (assignment === undefined || !live?.run) {
      throw new Error("Missing live Assignment");
    }
    expect(
      (
        await rig.core.router.supervisionInterrupt(
          {
            operationId: "interrupt:independent",
            incident: "incident:independent",
            ticket: "k1",
            assignment,
            expectedRevision: ticket.executionRevision ?? 0,
            expectedRun: live.run.taskId,
          },
          true,
          context,
        )
      ).status,
    ).toBe("accepted");
    await vi.waitFor(() => expect(calls).toBe(2), { timeout: 6000 });
    expect((await rig.core.harness.getTask(root, context))?.state.status).toBe(
      "terminal",
    );
    const k2 = await startTicket(rig.core, {
      key: "independent",
      content: "Unrelated owner task",
    });
    await vi.waitFor(
      async () => {
        expect(
          (await rig.core.router.ticket(k2, context)).assignments,
        ).toHaveLength(1);
        expect(rig.workIds).toHaveLength(2);
      },
      { timeout: 1500 },
    );
    // Pump storms and even a second facade caller cannot overlap live cleanup.
    const joined = rig.work.confirmInterruption(conversation, root, context);
    for (let pass = 0; pass < 5; pass++) {
      rig.core.router.schedulePump();
      await rig.core.router.idle();
    }
    expect(calls).toBe(2);
    await vi.waitFor(
      () =>
        expect(
          rig.errors.some((error) => String(error).includes("exceeded 10s")),
        ).toBe(true),
      { timeout: 11_000 },
    );
    rig.core.router.schedulePump();
    await rig.core.router.idle();
    expect(calls).toBe(2); // Timeout does not evict an uncancellable action.
    await rig.core.router.close();
    expect(
      rig.errors.some((error) =>
        String(error).includes("still in flight at close"),
      ),
    ).toBe(true);
    await rig.core.router.open(async () => {}, context);
    await rig.core.router.idle();
    expect(calls).toBe(2);
    expect(
      (await rig.core.harness.snapshot(WorkScope, conversation, context))
        ?.interruption?.quiesced,
    ).toBe(false);
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(false);
    expect(rig.release).not.toHaveBeenCalled();
    gate.resolve();
    await expect(joined).rejects.toThrow("deadline exceeded");
    await vi.waitFor(
      async () => {
        expect(
          (await rig.core.harness.snapshot(WorkScope, conversation, context))
            ?.interruption?.quiesced,
        ).toBe(true);
      },
      { timeout: 6000 },
    );
    expect(calls).toBe(3);
    expect(maxActive).toBe(1);
    expect(
      (await rig.core.router.ticket("k1", context)).assignments,
    ).toHaveLength(1);
    expect(rig.release).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
    await rig.core.close();
  }
}, 30_000);

it("requires child backend cleanup and managed-job stop witnesses before suspending an interrupted root", async () => {
  let jobsPending = false;
  const cancel = vi.fn<WorkActivity["cancel"]>().mockResolvedValue(undefined);
  const suspend = vi
    .fn<NonNullable<WorkEnvironment["suspend"]>>()
    .mockResolvedValue(undefined);
  const rig = await fixture("tree-busy", false, undefined, undefined, suspend, {
    cancel,
    pending: async () => jobsPending,
  });
  try {
    const root = await rig.id();
    await vi.waitFor(() => expect(rig.toolStarted()).toBe(true));
    jobsPending = true;
    const ticket = await rig.core.router.ticket("k1", context);
    const conversation = parseConversationId(ticket.conversation);
    const live = await rig.core.harness.snapshot(
      LiveDoc,
      conversation,
      context,
    );
    const assignment = ticket.assignments.at(-1);
    if (assignment?.number === undefined || !live?.run) {
      throw new Error("Missing live Assignment");
    }
    expect(
      (
        await rig.core.router.supervisionInterrupt(
          {
            operationId: "interrupt:tree",
            incident: "incident:tree",
            ticket: "k1",
            assignment: assignment.number,
            expectedRevision: ticket.executionRevision ?? 0,
            expectedRun: live.run.taskId,
          },
          true,
          context,
        )
      ).status,
    ).toBe("accepted");
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    expect(suspend).not.toHaveBeenCalled();
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(false);
    jobsPending = false;
    await vi.waitFor(() => expect(rig.toolStopped()).toBe(true));
    await vi.waitFor(() => expect(rig.release).toHaveBeenCalled());
    // Child abort terminality alone is insufficient: release is still failing.
    expect(suspend).not.toHaveBeenCalled();
    expect(
      await rig.core.harness.commit(
        (tx) => rig.core.router.resumeTicket(tx, "k1"),
        context,
      ),
    ).toBe(false);
    rig.release.mockResolvedValue(undefined);
    await rig.work.confirmInterruption(conversation, root, context);
    await vi.waitFor(async () => {
      await rig.work.confirmInterruption(conversation, root, context);
      expect(
        (await rig.core.harness.snapshot(WorkScope, conversation, context))
          ?.interruption?.quiesced,
      ).toBe(true);
    });
    expect(cancel.mock.calls.map((call) => call[1])).toEqual(
      expect.arrayContaining(rig.workIds),
    );
    expect(suspend.mock.calls.every(([work]) => work.workId === root)).toBe(
      true,
    );
    expect(rig.release.mock.calls.every(([work]) => work.workId !== root)).toBe(
      true,
    );
  } finally {
    jobsPending = false;
    rig.release.mockResolvedValue(undefined);
    await rig.core.close();
  }
});

it("reconciles an owner-ended failed interruption after SQLite reopen before allowing environment disposal", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-ended-interruption-"));
  const database = join(directory, "db.sqlite");
  const suspend = vi
    .fn<NonNullable<WorkEnvironment["suspend"]>>()
    .mockRejectedValue(new Error("backend still running"));
  let root: TaskId;
  let conversation: ReturnType<typeof parseConversationId>;
  try {
    const first = await fixture(
      "busy",
      false,
      undefined,
      await openNodeSqliteStorage(database),
      suspend,
    );
    try {
      root = await first.id();
      await vi.waitFor(() => expect(first.toolStarted()).toBe(true));
      const ticket = await first.core.router.ticket("k1", context);
      conversation = parseConversationId(ticket.conversation);
      const live = await first.core.harness.snapshot(
        LiveDoc,
        conversation,
        context,
      );
      const assignment = ticket.assignments.at(-1)?.number;
      if (assignment === undefined || !live?.run) {
        throw new Error("Missing live Assignment");
      }
      expect(
        (
          await first.core.router.supervisionInterrupt(
            {
              operationId: "interrupt:owner-ended",
              incident: "incident:owner-ended",
              ticket: "k1",
              assignment,
              expectedRevision: ticket.executionRevision ?? 0,
              expectedRun: live.run.taskId,
            },
            true,
            context,
          )
        ).status,
      ).toBe("accepted");
      await vi.waitFor(async () =>
        expect(
          (await first.core.harness.getTask(root, context))?.state.status,
        ).toBe("terminal"),
      );
      const works = await first.core.harness.commit(
        (tx) =>
          first.core.router.stopTicket(tx, "k1", "owner", "owner stop wins"),
        context,
      );
      await first.core.router.abortWorks(works, context);
      expect(await first.core.router.listTickets(context)).toHaveLength(0);
      await first.work.reconcileEnvironment(context);
      expect(first.reconcile.mock.calls.at(-1)?.[0]).toContainEqual({
        workId: root,
        conversationId: conversation,
      });
      expect(first.reconcile.mock.calls.at(-1)?.[2]).not.toContain(
        conversation,
      );
      expect(first.release).not.toHaveBeenCalled();
    } finally {
      await first.core.close();
    }
    const gate = Promise.withResolvers<void>();
    suspend.mockImplementation(async () => {
      await gate.promise;
    });
    const reopened = await fixture(
      "busy",
      false,
      undefined,
      await openNodeSqliteStorage(database),
      suspend,
    );
    try {
      reopened.core.router.schedulePump();
      await reopened.work.reconcileEnvironment(context);
      expect(reopened.reconcile.mock.calls.at(-1)?.[0]).toContainEqual({
        workId: root,
        conversationId: conversation,
      });
      expect(
        await reopened.core.harness.commit(
          (tx) => reopened.core.router.resumeTicket(tx, "k1"),
          context,
        ),
      ).toBe(false);
      gate.resolve();
      await vi.waitFor(
        async () =>
          expect(
            (
              await reopened.core.harness.snapshot(
                WorkScope,
                conversation,
                context,
              )
            )?.interruption?.quiesced,
          ).toBe(true),
        { timeout: 6000 },
      );
      await reopened.work.reconcileEnvironment(context);
      // Normal owner-ended GC now owns disposal: neither live nor retained.
      expect(reopened.reconcile.mock.calls.at(-1)?.[0]).not.toContainEqual({
        workId: root,
        conversationId: conversation,
      });
      expect(reopened.reconcile.mock.calls.at(-1)?.[2]).not.toContain(
        conversation,
      );
      expect((await reopened.core.router.ticket("k1", context)).status).toBe(
        "ended",
      );
      expect(
        await reopened.core.harness.commit(
          (tx) => reopened.core.router.resumeTicket(tx, "k1"),
          context,
        ),
      ).toBe(false);
      expect(reopened.workIds).toHaveLength(0);
      expect(reopened.release).not.toHaveBeenCalled();
    } finally {
      gate.resolve();
      await reopened.core.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("reopens a failed-abort pause without replay and accepts resume only with the owner bearer after quiescence", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-interruption-"));
  const database = join(directory, "db.sqlite");
  const suspend = vi
    .fn<NonNullable<WorkEnvironment["suspend"]>>()
    .mockRejectedValue(new Error("backend not stopped"));
  const first = await fixture(
    "busy",
    false,
    undefined,
    await openNodeSqliteStorage(database),
    suspend,
  );
  let request: import("../../src/core/supervision/index.ts").NudgeRequest;
  let receipt: import("../../src/core/supervision/index.ts").ControlReceipt;
  try {
    const id = await first.id();
    await vi.waitFor(() => expect(first.toolStarted()).toBe(true));
    const ticket = await first.core.router.ticket("k1", context);
    const conversation = parseConversationId(ticket.conversation);
    const live = await first.core.harness.snapshot(
      LiveDoc,
      conversation,
      context,
    );
    const assignment = ticket.assignments.at(-1)?.number;
    if (assignment === undefined || !live?.run) {
      throw new Error("Missing live Assignment");
    }
    request = {
      operationId: "interrupt:reopen",
      incident: "incident:reopen",
      ticket: "k1",
      assignment,
      expectedRevision: ticket.executionRevision ?? 0,
      expectedRun: live.run.taskId,
    };
    expect(
      (
        await first.core.router.supervisionInterrupt(
          {
            ...request,
            operationId: "wrong-run",
            expectedRun: request.expectedRun + 1,
          },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(
      (
        await first.core.router.supervisionInterrupt(
          {
            ...request,
            operationId: "wrong-assignment",
            assignment: assignment + 1,
          },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    const receipts = await Promise.all([
      first.core.router.supervisionInterrupt(request, true, context),
      first.core.router.supervisionInterrupt(request, true, context),
    ]);
    receipt = receipts[0];
    expect(receipts[1]).toEqual(receipt);
    expect(receipt.status).toBe("accepted");
    await vi.waitFor(async () =>
      expect(
        (await first.core.harness.getTask(id, context))?.state.status,
      ).toBe("terminal"),
    );
    await first.work.reconcileEnvironment(context);
    expect(first.reconcile.mock.calls.at(-1)?.[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ workId: id })]),
    );
    await first.core.harness.commit(
      (tx) =>
        first.core.router.messageTicket(
          tx,
          "k1",
          "retained owner input",
          "while-paused",
        ),
      context,
    );
    expect(
      (await first.core.router.ticket("k1", context)).pending,
    ).toHaveLength(1);
    expect(first.release).not.toHaveBeenCalled();
  } finally {
    await first.core.close();
  }
  const gate = Promise.withResolvers<void>();
  suspend.mockImplementation(async () => {
    await gate.promise;
  });
  const reopened = await fixture(
    "busy",
    false,
    undefined,
    await openNodeSqliteStorage(database),
    suspend,
  );
  const api = new ApiServer(reopened.core, "owner-secret").server;
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing address");
  }
  const url = `http://127.0.0.1:${address.port}/v1/tickets/k1/resume`;
  try {
    expect(
      await reopened.core.router.supervisionInterrupt(request, false, context),
    ).toEqual(receipt);
    expect(reopened.workIds).toHaveLength(0);
    expect(
      (await reopened.core.router.ticket("k1", context)).pending,
    ).toHaveLength(1);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { authorization: "Bearer supervision-secret" },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { authorization: "Bearer owner-secret" },
        })
      ).status,
    ).toBe(409);
    const ticket = await reopened.core.router.ticket("k1", context);
    const conversation = parseConversationId(ticket.conversation);
    gate.resolve();
    await vi.waitFor(
      async () =>
        expect(
          (
            await reopened.core.harness.snapshot(
              WorkScope,
              conversation,
              context,
            )
          )?.interruption?.quiesced,
        ).toBe(true),
      { timeout: 5000 },
    );
    expect(reopened.workIds).toHaveLength(0);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { authorization: "Bearer owner-secret" },
        })
      ).status,
    ).toBe(202);
    await vi.waitFor(() => expect(reopened.workIds).toHaveLength(1));
    expect(
      (
        await reopened.core.router.supervisionInterrupt(
          { ...request, operationId: "old-after-resume" },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    const works = await reopened.core.harness.commit(
      (tx) =>
        reopened.core.router.stopTicket(tx, "k1", "owner", "owner stop wins"),
      context,
    );
    await reopened.core.router.abortWorks(works, context);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { authorization: "Bearer owner-secret" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await reopened.core.router.supervisionInterrupt(
          { ...request, operationId: "after-stop" },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(
      await reopened.core.router.supervisionInterrupt(request, true, context),
    ).toEqual(receipt);
    expect(reopened.release).not.toHaveBeenCalled();
  } finally {
    gate.resolve();
    await new Promise<void>((resolve, reject) =>
      api.close((error) => (error ? reject(error) : resolve())),
    );
    await reopened.core.close();
    await rm(directory, { recursive: true, force: true });
  }
});
