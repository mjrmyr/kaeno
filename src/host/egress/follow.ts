import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import {
  parseConversationId,
  type Kaeno,
} from "../../core/application/index.ts";

export function egressCaller(conversation: ConversationId): string {
  return `conversation-${conversation}`;
}

export async function followForCaller(
  core: Kaeno,
  caller: string,
  thread: string,
): Promise<void> {
  const id = /^conversation-(\d+)$/.exec(caller)?.[1];
  if (id === undefined) {
    throw new Error(`${caller} is not a conversation`);
  }
  const conversation = parseConversationId(Number(id));
  await core.harness.commit(async (tx) => {
    const ticket = await core.router.ticketOfConversation(tx, conversation);
    if (!ticket) {
      throw new Error(`conversation ${conversation} belongs to no ticket`);
    }
    await core.router.follow(tx, ticket, thread);
  }, BACKGROUND_CONTEXT);
}
