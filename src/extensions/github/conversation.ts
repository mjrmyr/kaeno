import { createHash } from "node:crypto";
import { z } from "zod";
import { GitHubClient } from "./client.ts";

// Structural capability, injected by the host; extensions never import channels.
export type ConversationTarget =
  | { version: 1; repositoryId: number; kind: "issue-comment"; issue: number }
  | {
      version: 1;
      repositoryId: number;
      kind: "review-reply";
      pullRequest: number;
      rootCommentId: number;
    };
export interface ConversationRequest {
  operationId: string;
  target: ConversationTarget;
  text: string;
  reconcileOnly: boolean;
}
export function githubConversationTransport(options: {
  client: GitHubClient;
  installationId: number;
  repositoryIds: readonly number[];
  botId: number;
}): {
  send(
    request: ConversationRequest,
  ): Promise<{ externalId: string; url: string }>;
} {
  const allowed = new Set(options.repositoryIds);
  return {
    async send(
      request: ConversationRequest,
    ): Promise<{ externalId: string; url: string }> {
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
      );
      return { externalId: String(result.id), url: result.html_url };
    },
  };
}
