import type { Context } from "@earendil-works/chord";
import { z } from "zod";
import type { Binding } from "../conversation/index.ts";
import type { AgentReports, AgentRuntime, AgentSettings } from "./model.ts";
import { readPlan, type AgentRun } from "./plan.ts";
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
      const saved = z
        .object({ environment: z.string().nullable() })
        .parse(record.input);
      if (saved.environment !== (settings.environment?.identity ?? null)) {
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
  const environment = settings.environment;
  if (!environment) {
    return;
  }
  const live: AgentRun[] = [];
  for (const { record } of (await harness().inspect(context)).tasks) {
    if (record.kind !== "kaeno.agent" || record.state.status === "terminal") {
      continue;
    }
    const conversation = await harness().commit(
      (tx) => agentConversation(tx, record),
      context,
    );
    if (conversation !== undefined) {
      live.push({ agentRunId: record.id, conversationId: conversation });
    }
  }
  await environment.reconcile(
    live,
    harness(),
    await reports.retainedConversations(context),
  );
}
