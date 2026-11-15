import type { Context } from "@earendil-works/chord";
import type { ConversationId, TaskId } from "@earendil-works/pi-durable";
import { scanWorkRecords, workConversation } from "./directory.ts";
import type { WorkRuntime, WorkSettings } from "./model.ts";

/** SDK terminal state is not a backend stop witness. Retry strict cleanup bottom-up. */
export async function confirmDescendants(
  runtime: WorkRuntime,
  settings: WorkSettings,
  conversation: ConversationId,
  workId: TaskId,
  context: Context,
): Promise<boolean> {
  // inspect() exposes only live tasks. Durable scans must include terminal
  // descendants whose best-effort SDK cleanup failed (also after a restart).
  const records = await runtime.commit(scanWorkRecords, context);
  const subtree = new Set<ConversationId>([conversation]);
  const children = new Map<TaskId, ConversationId>();
  // Include terminal descendants: an SDK terminal state is not a backend stop witness.
  for (let changed = true; changed;) {
    changed = false;
    for (const record of records) {
      if (
        record.id === workId ||
        children.has(record.id) ||
        record.conversationId === null ||
        !subtree.has(record.conversationId)
      ) {
        continue;
      }
      const childConversation = await runtime.commit(
        (tx) => workConversation(tx, record),
        context,
      );
      if (childConversation === undefined) {
        throw new Error(
          "Cannot confirm descendant quiescence without conversation",
        );
      }
      children.set(record.id, childConversation);
      subtree.add(childConversation);
      changed = true;
    }
  }
  for (const [id, childConversation] of [...children].reverse()) {
    context.abortSignal?.throwIfAborted();
    await runtime.abortTask(id, context);
    const record = await runtime.getTask(id, context);
    if (record?.state.status !== "terminal") {
      return false;
    }
    if (
      await runtime.commit(async (tx) => {
        await settings.activity?.cancel(tx, id, "Assignment interrupted");
        return (await settings.activity?.pending(tx, id)) ?? false;
      }, context)
    ) {
      return false;
    }
    await settings.environment?.release(
      { workId: id, conversationId: childConversation },
      runtime,
    );
  }
  return true;
}
