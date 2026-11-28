import type { Context } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  defineDoc,
  type ConversationId,
  type Cursor,
  type EnvTarget,
  type JsonObject,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { randomBytes } from "node:crypto";
import type {
  AgentEnvironment,
  AgentEnvironmentRuntime,
  AgentRun,
} from "../../core/application/index.ts";
import type {
  SandboxIdentity,
  SandboxLimits,
  SandboxProvider,
} from "./sandbox-provider.ts";

interface SandboxIdentityData extends JsonObject {
  id: string;
  token: string;
  image: string;
}
interface SandboxState extends JsonObject {
  identity: SandboxIdentityData | null;
  holder: number | null;
}
const AgentSandbox = defineDoc<SandboxState>({
  kind: "kaeno.agent-sandbox",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ identity: null, holder: null }),
});

export class SandboxAgentEnvironment implements AgentEnvironment {
  readonly cwd = "/workspace";
  readonly identity: string;
  private readonly options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
  };
  private readonly transitions = new Map<ConversationId, Promise<unknown>>();
  constructor(options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
  }) {
    this.options = options;
    this.identity = options.sandbox.identity;
  }

  private async inOrder<T>(
    conversation: ConversationId,
    transition: () => Promise<T>,
  ): Promise<T> {
    const previous = this.transitions.get(conversation) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(transition);
    this.transitions.set(conversation, current);
    try {
      return await current;
    } finally {
      if (this.transitions.get(conversation) === current) {
        this.transitions.delete(conversation);
      }
    }
  }

  ensure(
    agent: AgentRun,
    runtime: AgentEnvironmentRuntime,
    context: Context,
  ): Promise<void> {
    return this.inOrder(agent.conversationId, async () => {
      const identity = await runtime.commit(async (tx) => {
        const state = await tx.doc(AgentSandbox, agent.conversationId);
        state.identity ??= {
          id: `agent-${agent.agentRunId}`,
          token: randomBytes(32).toString("hex"),
          image: this.options.image,
        };
        state.holder = Number(agent.agentRunId);
        return { ...state.identity };
      }, context);
      await this.options.sandbox.ensure(
        identity,
        {
          cwd: this.cwd,
          limits: this.options.limits,
        },
        context.abortSignal,
      );
    });
  }

  suspend(agent: AgentRun, runtime: AgentEnvironmentRuntime): Promise<void> {
    return this.inOrder(agent.conversationId, async () => {
      const state = await runtime.snapshot(
        AgentSandbox,
        agent.conversationId,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity && state.holder === Number(agent.agentRunId)) {
        await this.options.sandbox.stop(state.identity);
      }
    });
  }

  async release(
    agent: AgentRun,
    runtime: AgentEnvironmentRuntime,
  ): Promise<void> {
    const state = await runtime.snapshot(
      AgentSandbox,
      agent.conversationId,
      BACKGROUND_CONTEXT,
    );
    if (state?.identity) {
      await this.options.sandbox.remove(state.identity);
    }
  }

  async reconcile(
    live: readonly AgentRun[],
    runtime: AgentEnvironmentRuntime,
    retained: readonly ConversationId[],
  ): Promise<void> {
    const conversations = new Set([
      ...live.map((agent) => agent.conversationId),
      ...retained,
    ]);
    const identities: SandboxIdentity[] = [];
    for (const conversation of conversations) {
      const state = await runtime.snapshot(
        AgentSandbox,
        conversation,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity) {
        identities.push(state.identity);
      }
    }
    if (identities.length === 0 && !(await everOwnedSandbox(runtime))) {
      return;
    }
    await this.options.sandbox.reconcile(identities);
  }

  async executionEnvironment(
    target: EnvTarget,
    context: Context,
  ): Promise<ExecutionEnv | undefined> {
    const state = await target.read.snapshot(
      AgentSandbox,
      target.conversationId,
      context,
    );
    if (!state?.identity) {
      return undefined;
    }
    return this.options.sandbox.executionEnvironment(
      state.identity,
      target.cwd ?? this.cwd,
    );
  }
}
async function everOwnedSandbox(
  runtime: AgentEnvironmentRuntime,
): Promise<boolean> {
  let cursor: Cursor | undefined;
  do {
    const page = await runtime.commit(
      (tx) => tx.scanConversations({}, 100, cursor),
      BACKGROUND_CONTEXT,
    );
    for (const conversation of page.items) {
      const state = await runtime.snapshot(
        AgentSandbox,
        conversation.id,
        BACKGROUND_CONTEXT,
      );
      if (state?.identity) {
        return true;
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  return false;
}
