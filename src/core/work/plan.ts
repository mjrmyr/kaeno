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

/** A running WORK as its environment sees it. */
export interface WorkInstance {
  readonly workId: TaskId;
  readonly conversationId: ConversationId;
}
export interface WorkEnvironmentRuntime extends Pick<
  Harness,
  "commit" | "snapshot"
> {}

/** Consumer-owned: where participants run. Every method is idempotent and safe after restart. */
export interface WorkEnvironment {
  /** Stable, non-secret backend/target identity. Saved at admission; changes cannot resume unfinished work. */
  readonly identity: string;
  /** Working directory given to participants inside the environment. */
  readonly cwd: string;
  /** Optional live limit on unfinished works, checked at admission to avoid parent/child deadlocks. */
  capacity?(context: Context): Promise<number>;
  ensure(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
    context: Context,
  ): Promise<void>;
  /**
   * Optional supervision health check. Return a diagnostic only for confirmed loss of
   * an admitted sandbox; throw transport/auth errors so they can be reported and retried.
   * Never recreate a lost workspace behind a running participant.
   */
  check?(
    work: WorkInstance,
    runtime: WorkEnvironmentRuntime,
    context: Context,
  ): Promise<string | undefined>;
  release(work: WorkInstance, runtime: WorkEnvironmentRuntime): Promise<void>;
  suspend?(work: WorkInstance, runtime: WorkEnvironmentRuntime): Promise<void>;
  /** Remove resources no longer backing one of the given live works or retained conversations. */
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

/** Storage copy of a validated plan. */
export function storedPlan(plan: WorkPlan): JsonValue {
  return jsonValueSchema.parse(
    copyJson(plan, { omitUndefinedProperties: true }),
  );
}

export function assertPlanFits(plan: WorkPlan, surface: SetupSurface): void {
  assertSetupFits("Worker", plan.setup, surface);
}

/** Stable identity for all newly admitted work. */
export const WORKER_ID = "kaeno:worker";
