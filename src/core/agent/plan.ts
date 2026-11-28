import { copyJson, type Context, type JsonValue } from "@earendil-works/chord";
import type {
  ConversationId,
  EnvTarget,
  Harness,
  TaskId,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { z } from "zod";
import { setupSchema, type ConversationSetup } from "../conversation/index.ts";

export interface AgentPlan {
  readonly setup: ConversationSetup;
}

export interface AgentRun {
  readonly agentRunId: TaskId;
  readonly conversationId: ConversationId;
}
export interface AgentEnvironmentRuntime extends Pick<
  Harness,
  "commit" | "snapshot"
> {}

export interface AgentEnvironment {
  readonly identity: string;
  readonly cwd: string;
  capacity?(context: Context): Promise<number>;
  ensure(
    agent: AgentRun,
    runtime: AgentEnvironmentRuntime,
    context: Context,
  ): Promise<void>;
  lostReason?(
    agent: AgentRun,
    runtime: AgentEnvironmentRuntime,
    context: Context,
  ): Promise<string | undefined>;
  release(agent: AgentRun, runtime: AgentEnvironmentRuntime): Promise<void>;
  suspend?(agent: AgentRun, runtime: AgentEnvironmentRuntime): Promise<void>;
  reconcile(
    live: readonly AgentRun[],
    runtime: AgentEnvironmentRuntime,
    retained: readonly ConversationId[],
  ): Promise<void>;
  executionEnvironment(
    target: EnvTarget,
    context: Context,
  ): Promise<ExecutionEnv | undefined>;
}

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);
const planSchema = z.object({ setup: setupSchema });

export function readPlan(value: unknown): AgentPlan {
  return planSchema.parse(value);
}

export function storedPlan(plan: AgentPlan): JsonValue {
  return jsonValueSchema.parse(
    copyJson(plan, { omitUndefinedProperties: true }),
  );
}

export const AGENT_ID = "kaeno:agent";
