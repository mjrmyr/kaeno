import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  watchEvents,
  type ConversationId,
  type Harness,
} from "@earendil-works/pi-durable";

export async function logTaskGraph(harness: Harness): Promise<void> {
  const trace = await harness.watchTaskGraph(BACKGROUND_CONTEXT);
  let previous = trace.value.tasks;
  const observed = new Set<ConversationId>();
  trace.start(async ({ tasks }) => {
    for (const task of Object.values(tasks)) {
      if (!observed.has(task.conversationId)) {
        const events = await watchEvents(
          harness,
          task.conversationId,
          BACKGROUND_CONTEXT,
        );
        observed.add(task.conversationId);
        events.start(async (batch) => {
          for (const event of batch) {
            if (
              event.type === "message_end" ||
              event.type.startsWith("tool_execution_") ||
              event.type.startsWith("auto_retry_") ||
              event.type === "task_failed" ||
              event.type.startsWith("compaction_")
            ) {
              console.log(
                `[conversation ${task.conversationId}]`,
                JSON.stringify(event),
              );
            }
          }
        });
      }
      const before = previous[task.id];
      if (
        JSON.stringify(before?.state) !== JSON.stringify(task.state) ||
        before?.abortRequested !== task.abortRequested
      ) {
        console.log(
          `[conversation ${task.conversationId}] ${task.kind} #${task.id}: ${JSON.stringify(task.state)}${task.abortRequested ? " abort-requested" : ""}`,
        );
      }
    }
    for (const task of Object.values(previous)) {
      if (!tasks[task.id]) {
        console.log(
          `[conversation ${task.conversationId}] ${task.kind} #${task.id}: no longer live`,
        );
      }
    }
    previous = tasks;
  });
}
