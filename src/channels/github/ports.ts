import { z } from "zod";
import type { Tx } from "@earendil-works/pi-durable";

/** Host-supplied publication ownership; false means another ticket already owns this PR. */
export interface GitHubPublicationAdoption {
  adopt(
    tx: Tx,
    ticket: string,
    repository: number,
    pullRequest: number,
  ): Promise<boolean>;
}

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
export interface GitHubConversationTransport {
  send(request: {
    operationId: string;
    target: GitHubTarget;
    text: string;
    reconcileOnly: boolean;
    beforeCreate(): Promise<void>;
  }): Promise<{ externalId: string; url: string }>;
}
