import { createHash } from "node:crypto";
import { z } from "zod";
import type { GitHubClient } from "./client.ts";

export type ConversationTarget =
  | { kind: "issue-comment"; repositoryId: number; issue: number }
  | {
      kind: "review-reply";
      repositoryId: number;
      pullRequest: number;
      rootCommentId: number;
    };
export interface ConversationRequest {
  operationId: string;
  target: ConversationTarget;
  text: string;
  reconcileOnly: boolean;
  beforeCreate(): Promise<void>;
}
export interface ConversationTransport {
  send(
    request: ConversationRequest,
  ): Promise<{ externalId: string; url: string }>;
}

/** Posts router replies as the App bot, resolving the repository by numeric ID on every send. */
export function githubConversationTransport(options: {
  client: GitHubClient;
  installationId: number;
  repositoryIds: readonly number[];
  botId: number;
}): ConversationTransport {
  const allowed = new Set(options.repositoryIds);
  return {
    async send(request) {
      const id = z
        .number()
        .int()
        .positive()
        .safe()
        .parse(request.target.repositoryId);
      if (!allowed.has(id)) {
        throw new Error("GitHub conversation repository is not allowed");
      }
      z.string().min(1).max(60_000).parse(request.text);
      const token = await options.client.token(options.installationId, id);
      const repository = await options.client.repository(token, id);
      const marker = `<!-- kaeno-delivery:${createHash("sha256").update(request.operationId).digest("hex")} -->`;
      const result = await options.client.conversationComment(
        token,
        repository,
        request.target,
        request.text,
        marker,
        options.botId,
        request.reconcileOnly,
        () => request.beforeCreate(),
      );
      return { externalId: String(result.id), url: result.html_url };
    },
  };
}
