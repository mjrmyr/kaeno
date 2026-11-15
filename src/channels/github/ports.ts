import { z } from "zod";

const id = z.number().int().positive().safe();
export const githubTargetSchema = z.discriminatedUnion("kind", [
  z
    .object({
      version: z.literal(1),
      repositoryId: id,
      kind: z.literal("issue-comment"),
      issue: id,
    })
    .strict(),
  z
    .object({
      version: z.literal(1),
      repositoryId: id,
      kind: z.literal("review-reply"),
      pullRequest: id,
      rootCommentId: id,
    })
    .strict(),
]);
export type GitHubTarget = z.infer<typeof githubTargetSchema>;
export interface GitHubConversationTransport {
  /** Reconciliation must verify numeric bot author as well as marker and destination. */
  send(request: {
    operationId: string;
    target: GitHubTarget;
    text: string;
    /** A previous attempt might have created a comment. Never blindly create again. */
    reconcileOnly: boolean;
  }): Promise<{ externalId: string; url: string }>;
}
