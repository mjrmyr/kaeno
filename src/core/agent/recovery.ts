import type { Context } from "@earendil-works/chord";
import type { ConversationId } from "@earendil-works/pi-durable";
import { z } from "zod";
import type { Binding } from "../conversation/index.ts";
import {
  AgentScope,
  agentEnvironment,
  type AgentReports,
  type AgentRuntime,
  type AgentSettings,
} from "./model.ts";
import { readPlan, type AgentEnvironment, type AgentRun } from "./plan.ts";

const savedEnvironmentSchema = z.object({
  environment: z.string().nullable(),
  environmentId: z.string().nullish(),
});
import { agentConversation } from "./directory.ts";
export async function assertAgentRunEnvironmentsUnchanged(
  harness: () => AgentRuntime,
  settings: AgentSettings,
  context: Context,
): Promise<void> {
  const problems: string[] = [];
  for (const { record } of (await harness().inspect(context)).tasks) {
    if (record.kind !== "kaeno.agent" || record.state.status === "terminal") {
      continue;
    }
    try {
      const saved = savedEnvironmentSchema.parse(record.input);
      const environment = agentEnvironment(settings, saved.environmentId);
      if (saved.environment !== (environment?.identity ?? null)) {
        throw new Error(
          "Execution environment changed; restore the previous backend/target and finish or cancel this work before switching",
        );
      }
    } catch (error) {
      problems.push(
        `Agent #${record.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(
      [
        "Saved agent runs no longer fit the execution environment:",
        ...problems.map((problem) => `- ${problem}`),
        "Restore the previous environment; finish or cancel the affected work before changing configuration.",
      ].join("\n"),
    );
  }
}
export async function validateSavedBindings(
  harness: () => AgentRuntime,
  validate: (binding: Binding) => void,
  context: Context,
): Promise<void> {
  for (const { record } of (await harness().inspect(context)).tasks) {
    if (record.kind !== "kaeno.agent" || record.state.status === "terminal") {
      continue;
    }
    const plan = readPlan(
      z.object({ plan: z.unknown() }).parse(record.input).plan,
    );
    for (const binding of plan.setup.bindings ?? []) {
      validate(binding);
    }
  }
}
export async function reconcileEnvironment(
  harness: () => AgentRuntime,
  reports: AgentReports,
  settings: AgentSettings,
  context: Context,
): Promise<void> {
  const environments = new Map<
    AgentEnvironment,
    { live: AgentRun[]; retained: ConversationId[] }
  >();
  for (const environment of [
    settings.environment,
    ...(settings.namedEnvironments?.values() ?? []),
  ]) {
    if (environment) {
      environments.set(environment, { live: [], retained: [] });
    }
  }
  if (environments.size === 0) {
    return;
  }
  for (const { record } of (await harness().inspect(context)).tasks) {
    if (record.kind !== "kaeno.agent" || record.state.status === "terminal") {
      continue;
    }
    const conversation = await harness().commit(
      (tx) => agentConversation(tx, record),
      context,
    );
    if (conversation !== undefined) {
      const { environmentId } = savedEnvironmentSchema.parse(record.input);
      const environment = agentEnvironment(settings, environmentId);
      if (environment) {
        environments
          .get(environment)
          ?.live.push({ agentRunId: record.id, conversationId: conversation });
      }
    }
  }
  for (const conversation of await reports.retainedConversations(context)) {
    const scope = await harness().snapshot(AgentScope, conversation, context);
    const environment = scope?.environmentId
      ? settings.namedEnvironments?.get(scope.environmentId)
      : settings.environment;
    if (environment) {
      environments.get(environment)?.retained.push(conversation);
    }
  }
  for (const [environment, { live, retained }] of environments) {
    await environment.reconcile(live, harness(), retained);
  }
}
