import type { Context } from "@earendil-works/chord";
import {
  UsageDoc,
  type EntryRecord,
  type TaskGraphState,
  type UsageState,
} from "@earendil-works/pi-durable";
import {
  contentText,
  parseConversationId,
  parseEntryId,
  ticketState,
  type Kaeno,
  type Stored,
  type TicketRecord,
  type TriggerRecord,
} from "../../core/application/index.ts";

type TriggerView = Pick<
  Stored<TriggerRecord>,
  "id" | "at" | "source" | "actor" | "authority" | "mode"
> & {
  thread: string | null;
  disposition: Stored<TriggerRecord>["disposition"] | null;
  text: string;
};
type TicketView = Pick<
  Stored<TicketRecord>,
  | "id"
  | "title"
  | "agent"
  | "status"
  | "createdAt"
  | "updatedAt"
  | "conversation"
  | "replyThread"
  | "followed"
  | "assignments"
  | "reports"
> & {
  state: string;
  ended: Stored<TicketRecord>["ended"] | null;
  cost: number;
};
interface TaskView {
  id: number;
  kind: string;
  conversation: number;
  owner: number | null;
  background: boolean;
  abortRequested: boolean;
  state: TaskGraphState;
}
export interface Overview {
  router: { conversation: number; cost: number };
  triggers: TriggerView[];
  tickets: TicketView[];
  tasks: TaskView[];
}

const TRIGGER_TEXT = 600;
const TRIGGERS = 100;

function cost(usage: Readonly<UsageState> | undefined): number {
  return [
    ...Object.values(usage?.models ?? {}),
    ...Object.values(usage?.tools ?? {}),
  ].reduce((sum, bucket) => sum + bucket.cost.total, 0);
}

export async function overview(
  core: Kaeno,
  context: Context,
): Promise<Overview> {
  async function usageOf(conversation: number): Promise<number> {
    return cost(
      await core.harness.snapshot(
        UsageDoc,
        parseConversationId(conversation),
        context,
      ),
    );
  }
  const router = Number(await core.router.routerConversation(context));
  const triggers: TriggerView[] = [];
  for (const id of (await core.router.recentTriggers(context))
    .slice(-TRIGGERS)
    .toReversed()) {
    const trigger = await core.router.trigger(id, context);
    const text = contentText(trigger.content);
    triggers.push({
      id: trigger.id,
      at: trigger.at,
      source: trigger.source,
      thread: trigger.threads[0] ?? null,
      actor: trigger.actor,
      authority: trigger.authority,
      mode: trigger.mode,
      disposition: trigger.disposition ?? null,
      text:
        text.length > TRIGGER_TEXT ? `${text.slice(0, TRIGGER_TEXT)}…` : text,
    });
  }
  const tickets: TicketView[] = [];
  for (const ticket of (await core.router.listTickets(context, true))
    .slice()
    .reverse()) {
    tickets.push({
      id: ticket.id,
      title: ticket.title,
      agent: ticket.agent,
      state: ticketState(ticket),
      status: ticket.status,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      conversation: ticket.conversation,
      replyThread: ticket.replyThread,
      followed: ticket.followed,
      assignments: ticket.assignments,
      reports: ticket.reports,
      ended: ticket.ended ?? null,
      cost: await usageOf(ticket.conversation),
    });
  }
  const graph = await core.harness.taskGraph(context);
  const tasks = Object.values(graph.value.tasks).map((task): TaskView => ({
    id: Number(task.id),
    kind: task.kind,
    conversation: Number(task.conversationId),
    owner: task.owner === undefined ? null : Number(task.owner),
    background: task.background,
    abortRequested: task.abortRequested,
    state: task.state,
  }));
  graph.dispose();
  return {
    router: { conversation: router, cost: await usageOf(router) },
    triggers,
    tickets,
    tasks,
  };
}

export async function transcript(
  core: Kaeno,
  conversationId: number,
  page: {
    after: number | undefined;
    before: number | undefined;
    limit: number;
  },
  context: Context,
): Promise<{ entries: EntryRecord[]; more: boolean }> {
  const conversation = await core.harness.conversation(
    parseConversationId(conversationId),
    context,
  );
  if (!conversation) {
    throw new Error(`Unknown conversation ${conversationId}`);
  }
  const found = await conversation.entries(
    page.after === undefined
      ? {
          order: "descending",
          ...(page.before === undefined
            ? {}
            : { maxEntryId: parseEntryId(page.before - 1) }),
        }
      : { order: "ascending", minEntryId: parseEntryId(page.after + 1) },
    page.limit,
    undefined,
    context,
  );
  const entries = [...found.items];
  return {
    entries: page.after === undefined ? entries.reverse() : entries,
    more: found.next !== undefined,
  };
}
