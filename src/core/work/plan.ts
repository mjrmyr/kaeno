import { copyJson, type Context, type JsonValue } from "@earendil-works/chord";
import type {
  ConversationId,
  EnvTarget,
  Harness,
  TaskId,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { z } from "zod";
import {
  assertSetupFits,
  setupSchema,
  type ConversationSetup,
  type SetupSurface,
} from "../conversation/index.ts";

export interface WorkPlan {
  readonly setup: ConversationSetup;
}

export interface WorkInstance {
  readonly workId: TaskId;
  readonly conversationId: ConversationId;
}
export interface WorkEnvironmentRuntime extends Pick<
  Harness,
  "commit" | "snapshot"
> {}

export interface WorkEnvironment {
  readonly identity: string;
  readonly cwd: string;
  capacity?(context: Context): Promise<number>;
  ensure(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
    context: Context,
  ): Promise<void>;
  lostReason?(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
    context: Context,
  ): Promise<string | undefined>;
  release(work: WorkInstance, runtime: WorkEnvironmentRuntime): Promise<void>;
  suspend?(work: WorkInstance, runtime: WorkEnvironmentRuntime): Promise<void>;
  reconcile(
    live: readonly WorkInstance[],
    runtime: WorkEnvironmentRuntime,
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

export function readPlan(value: unknown): WorkPlan {
  return planSchema.parse(value);
}

export function storedPlan(plan: WorkPlan): JsonValue {
  return jsonValueSchema.parse(
    copyJson(plan, { omitUndefinedProperties: true }),
  );
}

export function assertPlanFits(plan: WorkPlan, surface: SetupSurface): void {
  assertSetupFits("Worker", plan.setup, surface);
}

export const WORKER_ID = "kaeno:worker";
