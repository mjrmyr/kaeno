import { z } from "zod";

const id = z.number().int().positive().safe();
export const githubTargetSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("issue-comment"),
      repositoryId: id,
      issue: id,
    })
    .strict(),
  z
    .object({
      kind: z.literal("review-reply"),
      repositoryId: id,
      pullRequest: id,
      rootCommentId: id,
    })
    .strict(),
]);
export type GitHubTarget = z.infer<typeof githubTargetSchema>;
/** Authenticated delivery. Reconciles by marker, numeric bot author and destination before it creates. */
export interface GitHubConversationTransport {
  send(request: {
    operationId: string;
    target: GitHubTarget;
    text: string;
    reconcileOnly: boolean;
    beforeCreate(): Promise<void>;
  }): Promise<{ externalId: string; url: string }>;
}
