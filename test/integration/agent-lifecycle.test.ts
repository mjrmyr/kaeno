import { DatabaseSync } from "node:sqlite";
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
  type AgentEnvironment,
} from "../../src/core/application/index.ts";
import {
  isRouterRequest,
  replies,
  ROUTER_ASSISTANT_TOOLS,
  sinceLastAnswer,
  startTicket,
} from "../mocks/router.ts";

async function fixture(
  mode: "final" | "paused" | "busy" | "tree",
  observerThrows = false,
  cleanupGate?: Promise<void>,
  storage?: Storage,
) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const model = { provider: "faux", modelId: "faux-1" };
  const errors: unknown[] = [];
  let lost: string | undefined;
  let transportError = false;
  let agentRunId: TaskId | undefined;
  const agentRunIds: TaskId[] = [];
  let toolStarted = false;
  let toolStopped = false;
  const release = vi
    .fn<AgentEnvironment["release"]>()
    .mockImplementation(async () => {
      await cleanupGate;
      throw new Error("DELETE forbidden");
    });
  const check = vi
    .fn<NonNullable<AgentEnvironment["lostReason"]>>()
    .mockImplementation(async (agent) => {
      if (transportError) {
        throw new Error("health API unavailable");
      }
      return agent.agentRunId === agentRunId ? lost : undefined;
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
        getCurrentSystemPrompt(request.messages).includes(
          "You are a Kaeno agent",
        )
      ) {
        if (mode === "final") {
          return fauxAssistantMessage("VERIFIED FINAL REPORT");
        }
        if (
          mode === "tree" &&
          getCurrentSystemPrompt(request.messages).includes(
            "generic child agents",
          )
        ) {
          return request.messages.some(
            (message) =>
              message.role === "toolResult" &&
              message.toolName === "start_agent",
          )
            ? fauxAssistantMessage("Waiting for child")
            : fauxAssistantMessage(
                [
                  fauxToolCall("start_agent", {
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
    database: new DatabaseSync(":memory:"),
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
    agent: {
      setup: {
        model,
        instructions: "AGENT",
        tools: ["message_parent", "block", "start_agent"],
      },
      tools: ["message_parent", "block", "start_agent"],
      maxConcurrent: 3,
      environment: {
        identity: "test:lifecycle",
        cwd: "/workspace",
        ensure: async (agent) => {
          agentRunId ??= agent.agentRunId;
          if (!agentRunIds.includes(agent.agentRunId)) {
            agentRunIds.push(agent.agentRunId);
          }
        },
        lostReason: check,
        release,
        reconcile: async () => {},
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
    await vi.waitFor(() => expect(agentRunId).toBeDefined());
    if (agentRunId === undefined) {
      throw new Error("Missing work");
    }
    return agentRunId;
  }
  return {
    core,
    delivered: async () =>
      (await replies(core)).filter((reply) => reply.text === "FINAL DELIVERED"),
    release,
    check,
    errors,
    id,
    lose: () => {
      lost = "sandbox Failed (DeadlineExceeded)";
    },
    transport: (value: boolean) => {
      transportError = value;
    },
    agentRunIds,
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
      expect(rig.agentRunIds).toHaveLength(2);
      expect(rig.toolStarted()).toBe(true);
      expect(
        JSON.stringify((await rig.core.harness.getTask(root, context))?.state),
      ).toContain('"awaiting":"children"');
    });
    rig.lose();
    await vi.waitFor(
      async () => {
        for (const id of rig.agentRunIds) {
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
    const child = rig.agentRunIds.find((id) => id !== root);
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
