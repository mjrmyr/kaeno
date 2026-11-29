import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord";
import type { TaskRecord } from "@earendil-works/pi-durable";
import { expect, it, vi } from "vitest";
import {
  createMockRuntime,
  createMockTransaction,
} from "../../../test/mocks/durable.ts";
import { conversationId, taskId } from "../../../test/mocks/identifiers.ts";
import {
  listAgents,
  NoAgentSlot,
  storedPlan,
  readPlan,
  AGENT_ID,
  Agents,
  AgentIndex,
  AgentScope,
  type AgentReports,
} from "./index.ts";
vi.mock("@earendil-works/pi-durable", async () => {
  const { createMockSdk } = await import("../../../test/mocks/sdk.ts");
  return createMockSdk();
});
function reports(): AgentReports {
  return {
    report: vi.fn<AgentReports["report"]>().mockResolvedValue(undefined),
    ended: vi.fn<AgentReports["ended"]>().mockResolvedValue(undefined),
    retainedConversations: vi
      .fn<AgentReports["retainedConversations"]>()
      .mockResolvedValue([]),
  };
}
function setup(): {
  agent: Agents;
  runtime: ReturnType<typeof createMockRuntime>;
  reports: AgentReports;
} {
  const runtime = createMockRuntime(createMockTransaction());
  const sink = reports();
  const agent = new Agents(() => runtime, sink, {
    setup: { model: { provider: "faux", modelId: "x" }, instructions: "" },
    surface: () => ({ tools: new Map(), extensions: new Map() }),
    maxDepth: 2,
    maxConcurrent: 4,
  });
  return { agent, runtime, reports: sink };
}
function pending(): TaskRecord<JsonValue, JsonValue, unknown> {
  return {
    id: taskId(24),
    conversationId: conversationId(12),
    kind: "kaeno.agent",
    version: 1,
    input: { title: "Job", agent: "root" },
    background: true,
    abortRequested: false,
    state: { status: "pending", checkpoint: { phase: "start" } },
  };
}
it("publishes orchestration and parent tools and reports an empty directory", async () => {
  const { agent, runtime } = setup();
  expect(agent.orchestrationTools.map((tool) => tool.name)).toEqual([
    "start_agent",
    "list_agents",
    "inspect_agent",
    "message_agent",
    "cancel_agent",
  ]);
  expect(agent.parentTools.map((tool) => tool.name)).toEqual([
    "message_parent",
    "report",
  ]);
  expect(await listAgents(() => runtime, conversationId(12))).toEqual([]);
  const start = agent.orchestrationTools.find(
    (tool) => tool.name === "start_agent",
  );
  if (!start) {
    throw new Error("Missing start_agent tool");
  }
  expect(start.parameters).toMatchObject({ required: ["title", "brief"] });
  expect(start.parameters).not.toHaveProperty("properties.agent");
  expect(start.description).not.toContain("Pick an agent");
});
it("preserves the durable task and document identities behind the public API", () => {
  const { agent } = setup();
  expect(agent.extension.name).toBe("kaeno-agent");
  expect(agent.extension.tasks).toHaveLength(1);
  const definition = agent.extension.tasks?.[0].definition;
  expect(definition).toMatchObject({ name: "kaeno.agent", version: 4 });
  expect(Object.keys(definition?.phases ?? {})).toEqual([
    "start",
    "supervise",
    "message",
    "report",
  ]);
  expect(AgentIndex.definition).toMatchObject({
    kind: "kaeno.agent-index",
    version: 1,
    scope: "conversation",
    history: "latest",
    fork: "initial",
  });
  expect(AgentIndex.definition.initial()).toEqual({ launches: {} });
  expect(AgentScope.definition).toMatchObject({
    kind: "kaeno.agent-node",
    version: 1,
    scope: "conversation",
    history: "latest",
    fork: "initial",
  });
  expect(AgentScope.definition.initial()).toEqual({
    agentRunId: null,
    environmentId: null,
    depth: 0,
    maxDepth: null,
    agent: null,
    plan: null,
    mailbox: null,
    question: null,
    progress: null,
    outcome: null,
  });
  expect(agent.extension.tools).toEqual([
    ...agent.orchestrationTools,
    ...agent.parentTools,
  ]);
  expect(agent.extension.tools?.every((tool) => tool.replay === "safe")).toBe(
    true,
  );
});
const states: [
  TaskRecord<JsonValue, JsonValue, unknown>["state"],
  boolean,
  string,
][] = [
  [{ status: "pending", checkpoint: { phase: "start" } }, false, "starting"],
  [
    { status: "running", checkpoint: { phase: "supervise", sent: 0 } },
    false,
    "running",
  ],
  [
    {
      status: "running",
      checkpoint: { phase: "message", sent: 1, seen: 3, message: "Which?" },
    },
    false,
    "awaiting-reply",
  ],
  [
    {
      status: "running",
      checkpoint: { phase: "supervise", sent: 1, awaiting: "reply" },
    },
    false,
    "awaiting-reply",
  ],
  [
    {
      status: "running",
      checkpoint: { phase: "supervise", sent: 0, awaiting: "children" },
    },
    false,
    "waiting-for-children",
  ],
  [
    { status: "running", checkpoint: { phase: "supervise", sent: 0 } },
    true,
    "cancelling",
  ],
  [
    {
      status: "terminal",
      outcome: {
        status: "completed",
        result: { status: "failed", text: "x" },
      },
    },
    false,
    "failed",
  ],
  [{ status: "terminal", outcome: { status: "aborted" } }, true, "aborted"],
];
it.each(states)(
  "lists indexed work with a status derived from its durable state (%j)",
  async (state, abortRequested, status) => {
    const { runtime } = setup();
    vi.spyOn(runtime, "snapshot").mockResolvedValue({
      launches: { call: taskId(24) },
    });
    const { memos: _memos, ...record } = pending();
    const base = { ...record, abortRequested };
    vi.spyOn(runtime, "getTask").mockResolvedValue(
      state.status === "terminal" || state.status === "completing"
        ? { ...base, state }
        : { ...base, state },
    );
    expect(await listAgents(() => runtime, conversationId(12))).toEqual([
      { id: taskId(24), title: "Job", agent: "root", status },
    ]);
  },
);
it("recognizes a full slot so the router can queue a ticket instead of failing it", () => {
  const { agent } = setup();
  expect(agent.isNoSlot(new NoAgentSlot("full"))).toBe(true);
  expect(agent.isNoSlot(new Error("full"))).toBe(false);
});

it("admits work with the generic setup", async () => {
  const tx = createMockTransaction();
  vi.mocked(tx.scanTasks).mockResolvedValue({ items: [] });
  const created = vi.spyOn(tx, "createTask").mockResolvedValue(taskId(25));
  const runtime = createMockRuntime(tx);
  const setup = {
    model: { provider: "faux", modelId: "new" },
    instructions: "",
  };
  const agent = new Agents(() => runtime, reports(), {
    setup,
    surface: () => ({ tools: new Map(), extensions: new Map() }),
    maxDepth: 2,
    maxConcurrent: 4,
  });
  expect(
    await agent.launch(
      {
        owner: conversationId(12),
        key: "assignment",
        ticket: "k1",
        title: "Job",
        content: "Do the job",
        conversation: conversationId(13),
        reserve: 0,
      },
      context,
    ),
  ).toBe(taskId(25));
  expect(created.mock.calls[0][1]).toMatchObject({
    agent: AGENT_ID,
    plan: storedPlan({ setup }),
  });
});

it("does not accept historical multi-agent plans", () => {
  expect(() =>
    readPlan({
      root: "old",
      participants: {
        old: { id: "old", description: "", setup: { instructions: "" } },
      },
    }),
  ).toThrow();
});
