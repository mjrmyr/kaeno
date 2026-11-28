import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  getCurrentSystemPrompt,
  getCurrentTools,
  Type,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  defineExtension,
  defineTool,
  MemoryStorage,
  AgentDoc,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  isRouterRequest,
  ROUTER_ASSISTANT_TOOLS,
  startTicket,
  ticketWhen,
} from "../mocks/router.ts";

it("runs generic delegation through resolved setups, keeps child setup, exact tools and the stored plan", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const model = { provider: "faux", modelId: "faux-1" };
  const setup = { model, instructions: "PARENT", tools: ["start_agent"] };
  const prompts: string[] = [];
  faux.setResponses(
    Array.from({ length: 30 }, () => async (request) => {
      const system = getCurrentSystemPrompt(request.messages);
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      if (isRouterRequest(request)) {
        return fauxAssistantMessage("ok");
      }
      if (
        system.includes("generic child agents") &&
        last?.role === "user" &&
        !JSON.stringify(last.content).includes("Child Agent")
      ) {
        setup.instructions = "CHANGED";
        return fauxAssistantMessage(
          [
            fauxToolCall("start_agent", {
              title: "Leaf",
              brief: "Answer",
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (system.includes("generic child agents")) {
        return fauxAssistantMessage(
          last?.role === "toolResult" ? "Waiting for child." : "PARENT REPORT",
        );
      }
      if (system.includes("You are a Kaeno agent")) {
        prompts.push(system);
        return fauxAssistantMessage("LEAF REPORT");
      }
      throw new Error("Unexpected model request");
    }),
  );
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    agent: {
      setup,
      tools: ["start_agent"],
      maxDepth: 2,
      maxConcurrent: 3,
    },
  });
  try {
    const ticket = await startTicket(core, {
      title: "Parent",
      content: "Coordinate",
    });
    const done = await ticketWhen(
      core,
      ticket,
      (value) => value.reports.some((report) => report.state === "ready"),
      "the parent's report",
    );
    expect(done.reports.at(-1)).toMatchObject({
      state: "ready",
      summary: "PARENT REPORT",
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("PARENT");
    expect(prompts[0]).not.toContain("CHANGED");
    const conversations = await core.harness.commit(
      (tx) => tx.scanConversations({}, 100),
      context,
    );
    const setups = await Promise.all(
      conversations.items.map((conversation) =>
        core.harness.snapshot(AgentDoc, conversation.id, context),
      ),
    );
    expect(
      setups.some(
        (setup) =>
          setup?.instructions?.startsWith("PARENT") &&
          Array.isArray(setup.tools) &&
          setup.tools.length === 1,
      ),
    ).toBe(true);
    const record = (
      await core.harness.commit((tx) => tx.scanTasks({}, 100), context)
    ).items.find((task) => task.kind === "kaeno.agent");
    expect(record?.version).toBe(4);
    expect(record?.input).toMatchObject({
      parent: { kind: "ticket", ticket },
      conversation: { kind: "ticket", id: done.conversation },
      plan: {
        setup: {
          model,
          instructions: expect.any(String),
          tools: ["start_agent"],
        },
      },
    });
    expect(
      Object.keys(
        z
          .object({ plan: z.record(z.string(), z.unknown()) })
          .parse(record?.input).plan,
      ),
    ).toEqual(["setup"]);
  } finally {
    await core.close();
  }
});

it("rejects a generic agent setup that selects unavailable tools", async () => {
  const model = { provider: "faux", modelId: "faux-1" };
  await expect(
    openKaeno({
      database: new DatabaseSync(":memory:"),
      storage: new MemoryStorage(),
      models: createModels(),
      assistant: {
        model,
        instructions: "ROUTER",
        tools: [...ROUTER_ASSISTANT_TOOLS],
      },
      agent: {
        setup: { model, instructions: "AGENT", tools: ["missing_tool"] },
        tools: [],
      },
    }),
  ).rejects.toThrow('tool "missing_tool" is not available here');
});

it.each(["message_parent", "report", "start_agent", "list_agents"])(
  "keeps the AGENT tool %s out of the assistant's selectable tools",
  async (tool) => {
    await expect(
      openKaeno({
        database: new DatabaseSync(":memory:"),
        storage: new MemoryStorage(),
        models: createModels(),
        assistant: {
          model: { provider: "faux", modelId: "faux-1" },
          instructions: "ROUTER",
          tools: [tool],
        },
        agent: {
          setup: {
            model: { provider: "faux", modelId: "faux-1" },
            instructions: "AGENT",
            tools: [],
          },
          tools: [],
        },
      }),
    ).rejects.toThrow(`Assistant: tool "${tool}" is not available here`);
  },
);

it("resumes a saved unfinished tree without a removed tool and its extension, including child agents from the saved plan", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-plan-recovery-"));
  const path = join(directory, "db.sqlite");
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const model = { provider: "faux", modelId: "faux-1" };
  const read = defineTool({
    name: "read_test",
    description: "Test",
    parameters: Type.Object({}),
    execute: async () => ({}),
  });
  const extension = {
    durable: defineExtension({ name: "test-reader", tools: [read] }),
  };
  const offered: string[][] = [];
  faux.setResponses(
    Array.from({ length: 10 }, () => async (request) => {
      if (isRouterRequest(request)) {
        return fauxAssistantMessage("ok");
      }
      offered.push(getCurrentTools(request.messages).map((tool) => tool.name));
      const system = getCurrentSystemPrompt(request.messages);
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      if (!system.includes("generic child agents")) {
        return fauxAssistantMessage("LEAF REPORT");
      }
      if (
        last?.role === "user" &&
        !JSON.stringify(last.content).includes("Child Agent")
      ) {
        return fauxAssistantMessage(
          [fauxToolCall("start_agent", { title: "Leaf", brief: "Answer" })],
          { stopReason: "toolUse" },
        );
      }
      return fauxAssistantMessage(
        last?.role === "toolResult" ? "Waiting for child." : "PARENT REPORT",
      );
    }),
  );
  let ensuring = false;
  const pending = {
    identity: "test:pending",
    cwd: "/workspace",
    ensure: async (_agent: unknown, _runtime: unknown, ctx: typeof context) => {
      ensuring = true;
      await new Promise<void>((_resolve, reject) => {
        if (ctx.abortSignal?.aborted) {
          reject(ctx.abortSignal.reason);
          return;
        }
        ctx.abortSignal?.addEventListener(
          "abort",
          () => reject(ctx.abortSignal?.reason),
          { once: true },
        );
      });
    },
    release: async () => {},
    reconcile: async () => {},
    executionEnvironment: async () => undefined,
  };
  const assistant = {
    model,
    instructions: "ROUTER",
    tools: [...ROUTER_ASSISTANT_TOOLS],
  };
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    storage: await openNodeSqliteStorage(path),
    models,
    assistant,
    extensions: [extension],
    agent: {
      setup: {
        model,
        instructions: "AGENT",
        tools: ["start_agent", read.name],
      },
      tools: ["start_agent", read.name],
      maxDepth: 2,
      environment: pending,
    },
  });
  let ticket: string;
  try {
    ticket = await startTicket(core, { title: "Pending", content: "Wait" });
    await vi.waitFor(() => expect(ensuring).toBe(true));
  } finally {
    await core.close();
  }
  const reopened = await openKaeno({
    database: new DatabaseSync(":memory:"),
    storage: await openNodeSqliteStorage(path),
    models,
    assistant,
    agent: {
      setup: { model, instructions: "AGENT", tools: ["start_agent"] },
      tools: ["start_agent"],
      maxDepth: 2,
      environment: { ...pending, ensure: async () => {} },
    },
  });
  try {
    const done = await ticketWhen(
      reopened,
      ticket,
      (value) => value.reports.some((report) => report.state === "ready"),
      "the parent's report",
    );
    expect(done.reports.at(-1)).toMatchObject({ summary: "PARENT REPORT" });
    expect(offered.flat()).toContain("start_agent");
    expect(offered.flat()).not.toContain(read.name);
  } finally {
    await reopened.close();
    await rm(directory, { recursive: true, force: true });
  }
});
