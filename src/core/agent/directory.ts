import type { Context, JsonValue } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  AssistantEntry,
  LiveDoc,
  type ConversationId,
  type Cursor,
  type EntryRecord,
  type TaskId,
  type TaskRecord,
  type Tx,
} from "@earendil-works/pi-durable";
import { z } from "zod";
import { parseConversationId } from "../durable/index.ts";
import {
  AgentIndex,
  AgentScope,
  briefRequestId,
  checkpointSchema,
  agentConversationSchema,
  type AgentDetails,
  type AgentRuntime,
  type AgentView,
} from "./model.ts";
const LIVE = ["pending", "running", "waiting", "completing"] as const;
const agentInputSchema = z.object({ title: z.string(), agent: z.string() });
const resultSchema = z.object({ status: z.string() });
export function assistantText(entry: EntryRecord): string | undefined {
  if (entry.kind !== AssistantEntry.kind) {
    return undefined;
  }
  const content = entry.model?.[0]?.content ?? [];
  const text =
    typeof content === "string"
      ? content
      : content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("");
  return text.trim() || undefined;
}
async function latestAnswer(
  tx: Tx,
  conversationId: ConversationId,
): Promise<string | undefined> {
  const { items } = await tx.scanEntries({ conversationId }, 64);
  for (const entry of items) {
    const text = assistantText(entry);
    if (text !== undefined) {
      return text.slice(0, 64000);
    }
  }
  return undefined;
}
export async function agentConversation(
  tx: Tx,
  record: { id: TaskId; input: unknown },
): Promise<ConversationId | undefined> {
  const saved = z
    .object({ conversation: agentConversationSchema })
    .safeParse(record.input);
  if (saved.success && saved.data.conversation.kind === "ticket") {
    return parseConversationId(saved.data.conversation.id);
  }
  return (await tx.scanConversations({ ownerTaskId: record.id }, 1)).items[0]
    ?.id;
}
export async function liveAgentRuns(
  tx: Tx,
  conversationId?: ConversationId,
): Promise<TaskId[]> {
  const ids: TaskId[] = [];
  for (const status of LIVE) {
    let cursor: Cursor | undefined;
    do {
      const page = await tx.scanTasks(
        { conversationId, kind: "kaeno.agent", status },
        256,
        cursor,
      );
      ids.push(...page.items.map((task) => task.id));
      cursor = page.next;
    } while (cursor !== undefined);
  }
  return ids;
}
function describeAgent(
  record: TaskRecord<JsonValue, JsonValue, unknown>,
): string {
  const state = record.state;
  if (state.status === "terminal") {
    return state.outcome.status === "completed"
      ? resultSchema.parse(state.outcome.result).status
      : state.outcome.status;
  }
  if (record.abortRequested) {
    return "cancelling";
  }
  const checkpoint = checkpointSchema.safeParse(
    "checkpoint" in state ? state.checkpoint : undefined,
  );
  if (!checkpoint.success) {
    return state.status;
  }
  if (
    checkpoint.data.phase === "message" ||
    checkpoint.data.awaiting === "reply"
  ) {
    return "awaiting-reply";
  }
  if (checkpoint.data.awaiting === "children") {
    return "waiting-for-children";
  }
  return checkpoint.data.phase === "start" ? "starting" : "running";
}
export async function listAgents(
  harness: () => AgentRuntime,
  conversationId: ConversationId,
): Promise<AgentView[]> {
  const index = await harness().snapshot(
    AgentIndex,
    conversationId,
    BACKGROUND_CONTEXT,
  );
  const result: AgentView[] = [];
  for (const id of Object.values(index?.launches ?? {})) {
    const view = await viewAgent(harness, id);
    if (view) {
      result.push(view);
    }
  }
  return result;
}
async function viewAgent(
  harness: () => AgentRuntime,
  id: TaskId,
): Promise<AgentView | undefined> {
  const record = await harness().getTask(id, BACKGROUND_CONTEXT);
  if (!record) {
    return undefined;
  }
  const input = agentInputSchema.parse(record.input);
  return {
    id,
    title: input.title,
    agent: input.agent,
    status: await refineStatus(harness, record, describeAgent(record)),
  };
}
async function refineStatus(
  harness: () => AgentRuntime,
  record: TaskRecord<JsonValue, JsonValue, unknown>,
  status: string,
): Promise<string> {
  if (status !== "awaiting-reply" && status !== "waiting-for-children") {
    return status;
  }
  const checkpoint = checkpointSchema.safeParse(
    "checkpoint" in record.state ? record.state.checkpoint : undefined,
  );
  if (!checkpoint.success || checkpoint.data.conversation === undefined) {
    return status;
  }
  const conversation = z
    .custom<ConversationId>((value) => typeof value === "number")
    .parse(checkpoint.data.conversation);
  if (
    (await harness().snapshot(LiveDoc, conversation, BACKGROUND_CONTEXT))?.run
  ) {
    return "running";
  }
  const scope = await harness().snapshot(
    AgentScope,
    conversation,
    BACKGROUND_CONTEXT,
  );
  return status === "awaiting-reply" && scope?.question?.answered
    ? "resuming"
    : status;
}
const MAX_AGENT_ANCESTRY = 16;
async function assertBelow(
  harness: () => AgentRuntime,
  caller: ConversationId,
  id: TaskId,
  owner: ConversationId | undefined,
  context: Context,
): Promise<void> {
  for (let level = 0; owner !== caller; level++) {
    const scope =
      owner === undefined || level > MAX_AGENT_ANCESTRY
        ? undefined
        : await harness().snapshot(AgentScope, owner, context);
    if (!scope || scope.agentRunId === null) {
      throw new Error(`Agent #${id} is not below this conversation`);
    }
    owner = (await harness().getTask(scope.agentRunId, context))
      ?.conversationId;
  }
}
export async function inspectAgent(
  harness: () => AgentRuntime,
  caller: ConversationId,
  id: TaskId,
  context: Context,
): Promise<AgentDetails> {
  const target = await harness().getTask(id, context);
  await assertBelow(
    harness,
    caller,
    id,
    target?.kind === "kaeno.agent" ? target.conversationId : undefined,
    context,
  );
  const view = await viewAgent(harness, id);
  if (!view) {
    throw new Error(`Agent #${id} is missing`);
  }
  const conversationId = target
    ? await harness().commit((tx) => agentConversation(tx, target), context)
    : undefined;
  if (conversationId === undefined) {
    return { ...view, children: [] };
  }
  const conversation = { id: conversationId };
  const scope = await harness().snapshot(AgentScope, conversation.id, context);
  const latest = await harness().commit(
    (tx) => latestAnswer(tx, conversation.id),
    context,
  );
  const question =
    view.status === "awaiting-reply" && scope?.question?.answered === false
      ? scope.question
      : undefined;
  return {
    ...view,
    message: question?.text ?? scope?.mailbox?.text ?? undefined,
    pendingQuestion: question && {
      id: question.id,
      text: question.text,
      askedAt: question.askedAt,
    },
    progress: scope?.progress ?? undefined,
    latest: latest?.slice(0, 4000),
    children: await listAgents(harness, conversation.id),
  };
}
export async function requireChild(
  harness: () => AgentRuntime,
  caller: ConversationId,
  id: TaskId,
  context: Context,
): Promise<{ conversation?: ConversationId }> {
  const record = await harness().getTask(id, context);
  if (
    !record ||
    record.kind !== "kaeno.agent" ||
    record.conversationId !== caller
  ) {
    throw new Error(`Agent #${id} was not started here`);
  }
  if (record.state.status === "terminal" || record.abortRequested) {
    throw new Error(`Agent #${id} has already finished`);
  }
  const checkpoint = checkpointSchema.safeParse(
    "checkpoint" in record.state ? record.state.checkpoint : undefined,
  );
  if (
    !checkpoint.success ||
    !["supervise", "message"].includes(checkpoint.data.phase)
  ) {
    return {};
  }
  const conversation = z
    .custom<ConversationId>((value) => typeof value === "number")
    .parse(checkpoint.data.conversation);
  const briefed = await harness().commit(
    (tx) => tx.submissionByRequest(conversation, briefRequestId(id)),
    context,
  );
  return briefed ? { conversation } : {};
}
