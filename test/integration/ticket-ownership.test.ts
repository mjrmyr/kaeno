import type { Tx } from "@earendil-works/pi-durable";
import { expect, it, vi } from "vitest";
import { parseConversationId } from "../../src/core/durable/index.ts";
import { AgentScope } from "../../src/core/agent/index.ts";
import { Engine, TicketRef } from "../../src/core/router/index.ts";

function fixture() {
  const refs = new Map<number, string>();
  const agentRuns = new Map<number, number>();
  const tasks = new Map<number, object>();
  const tx: Tx = Object.assign(Object.create(null), {
    doc: vi.fn<(doc: unknown, id: number) => Promise<object>>(
      async (doc, id) => {
        if (doc === TicketRef) {
          return { ticket: refs.get(id) ?? null };
        }
        if (doc === AgentScope) {
          return { agentRunId: agentRuns.get(id) ?? null };
        }
        throw new Error("Unexpected document");
      },
    ),
    task: vi.fn<(id: number) => Promise<object | undefined>>(async (id) =>
      tasks.get(id),
    ),
  });
  const engine: Engine = Object.create(Engine.prototype);
  function resolve(id: number) {
    return engine.ticketOfConversation(tx, parseConversationId(id));
  }
  function agent(id: number, parent: object) {
    agentRuns.set(id, id);
    tasks.set(id, { input: { parent }, state: { status: "terminal" } });
  }
  return { refs, agentRuns, tasks, tx, engine, resolve, agent };
}

it("prefers direct ticket ownership over AGENT ancestry", async () => {
  const fixtureState = fixture();
  fixtureState.refs.set(1, "k1");
  fixtureState.agent(1, { kind: "ticket", ticket: "k2" });
  expect(await fixtureState.resolve(1)).toBe("k1");
  expect(fixtureState.tx.task).not.toHaveBeenCalled();
});

it("resolves ended nested AGENT without direct refs", async () => {
  const fixtureState = fixture();
  fixtureState.agent(3, { kind: "agent", conversationId: 2 });
  fixtureState.agent(2, { kind: "agent", conversationId: 1 });
  fixtureState.agent(1, { kind: "ticket", ticket: "k7" });
  expect(await fixtureState.resolve(3)).toBe("k7");
  fixtureState.refs.set(1, "k8");
  expect(await fixtureState.resolve(3)).toBe("k8");
});

it("leaves standalone and missing AGENT records unowned", async () => {
  const fixtureState = fixture();
  expect(await fixtureState.resolve(1)).toBeUndefined();
  fixtureState.agent(2, { kind: "agent", conversationId: 1 });
  expect(await fixtureState.resolve(2)).toBeUndefined();
  fixtureState.tasks.clear();
  expect(await fixtureState.resolve(2)).toBeUndefined();
});

it("terminates self and multi-conversation ancestry cycles", async () => {
  const fixtureState = fixture();
  fixtureState.agent(1, { kind: "agent", conversationId: 1 });
  expect(await fixtureState.resolve(1)).toBeUndefined();
  fixtureState.agent(1, { kind: "agent", conversationId: 2 });
  fixtureState.agent(2, { kind: "agent", conversationId: 1 });
  expect(await fixtureState.resolve(1)).toBeUndefined();
});
