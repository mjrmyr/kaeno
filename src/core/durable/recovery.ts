import type { Context } from "@earendil-works/chord";
import type { Harness, RegistryReader } from "@earendil-works/pi-durable";

export async function assertRecoveryCompatible(
  harness: Harness,
  registry: RegistryReader,
  context: Context,
): Promise<void> {
  const snapshot = registry.snapshot();
  const inspection = await harness.inspect(context);
  if (inspection.scheduling !== "paused") {
    throw new Error(
      "Recovery compatibility must be checked before scheduling or accepting input.",
    );
  }
  const problems: string[] = [];
  for (const { record, state } of inspection.tasks) {
    const definition = snapshot.task(record.kind)?.definition;
    let reason: string | undefined;
    if (state.kind === "blocked") {
      reason = state.reason;
    } else if (state.kind === "waiting") {
      if (!definition) {
        reason = "missing_task";
      } else if (definition.version < record.version) {
        reason = "task_too_old";
      } else if (definition.version > record.version && !definition.migrate) {
        reason = "migration_failed (no migration)";
      }
    }
    if (reason) {
      problems.push(
        `Task ${record.id} in conversation ${record.conversationId}: ${reason} (${record.kind}, saved version ${record.version}, installed version ${definition?.version ?? "missing"}).`,
      );
    }
  }

  if (problems.length > 0) {
    throw new Error(
      [
        "Startup recovery is incompatible with the installed definitions:",
        ...problems.map((problem) => `- ${problem}`),
        "Restore compatible extensions/task versions or provide explicit migrations before restarting. Settle tasks before retiring their code; do not blindly abort missing-code tasks, whose cleanup cannot run.",
      ].join("\n"),
    );
  }
}
