import { createHash } from "node:crypto";
import { z } from "zod";
import {
  githubAdapter,
  rejectWebhook,
  type WebhookAdapter,
} from "../webhooks/index.ts";
import { githubTargetSchema } from "./ports.ts";

const id = z.number().int().positive().safe();
const account = z.object({ id, login: z.string(), type: z.string() });
export const githubContextSchema = z.object({
  repositoryId: id,
  repositoryName: z.string(),
  installationId: id,
  sender: account,
  author: account.optional(),
  owner: z.boolean(),
  addressed: z.boolean(),
  event: z.string(),
  action: z.string(),
  /** Signed entity/revision identity, independent of webhook delivery IDs. */
  identity: z.string(),
  occurredAt: z.string().optional(),
  target: githubTargetSchema.optional(),
});
export interface GitHubIdentityConfiguration {
  installationId: number;
  repositoryIds: readonly number[];
  ownerId: number;
  botId: number;
  botLogin: string;
}
/** Legacy descriptions plus signed, allowlisted numeric identity and exact reply semantics. */
export function githubConversationAdapter(
  secret: string,
  config: GitHubIdentityConfiguration,
): WebhookAdapter {
  const legacy = githubAdapter(secret);
  const allowed = new Set(config.repositoryIds);
  const mention = new RegExp(
    `(^|[^A-Za-z0-9_-])@${config.botLogin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_-])`,
    "i",
  );
  return {
    read(headers, body) {
      const event = legacy.read(headers, body); // signature checked before parsing identity
      if (!event) {
        return null;
      }
      const payload = z
        .object({
          action: z.string(),
          sender: account,
          repository: z.object({ id, full_name: z.string() }),
          installation: z.object({ id }),
          issue: z
            .object({
              number: id,
              user: account,
              body: z.string().nullish(),
              updated_at: z.string().optional(),
            })
            .optional(),
          pull_request: z
            .object({
              number: id,
              user: account,
              body: z.string().nullish(),
              updated_at: z.string().optional(),
            })
            .optional(),
          comment: z
            .object({
              id,
              user: account,
              body: z.string(),
              in_reply_to_id: id.optional(),
              updated_at: z.string().optional(),
              commit_id: z.string().optional(),
              diff_hunk: z.string().optional(),
            })
            .optional(),
          review: z
            .object({
              id: id.optional(),
              user: account,
              body: z.string().nullish(),
              submitted_at: z.string().optional(),
            })
            .optional(),
        })
        .parse(JSON.parse(body.toString("utf8")));
      if (
        payload.installation.id !== config.installationId ||
        !allowed.has(payload.repository.id)
      ) {
        rejectWebhook("GitHub installation or repository is not allowed");
      }
      if (payload.sender.id === config.botId) {
        return null;
      }
      const kind = String(headers["x-github-event"]);
      const subject =
        payload.comment ??
        payload.review ??
        payload.issue ??
        payload.pull_request;
      const author = subject?.user;
      const text = subject?.body ?? "";
      const number = payload.issue?.number ?? payload.pull_request?.number;
      let target: import("./ports.ts").GitHubTarget | undefined;
      if (number !== undefined) {
        target = {
          version: 1,
          repositoryId: payload.repository.id,
          kind: "issue-comment",
          issue: number,
        };
        if (kind === "pull_request_review_comment" && payload.comment) {
          target = {
            version: 1,
            repositoryId: payload.repository.id,
            kind: "review-reply",
            pullRequest: number,
            rootCommentId: payload.comment.in_reply_to_id ?? payload.comment.id,
          };
        }
      }
      const occurredAt =
        payload.comment?.updated_at ??
        payload.review?.submitted_at ??
        payload.issue?.updated_at ??
        payload.pull_request?.updated_at;
      const identity = JSON.stringify([
        payload.repository.id,
        kind,
        payload.action,
        payload.comment?.id ?? payload.review?.id ?? number,
        occurredAt ?? null,
        // A signed content fingerprint is a revision fallback for incomplete
        // timestamps/IDs, never an assertion from comment prose.
        createHash("sha256").update(text).digest("hex"),
      ]);
      event.context = githubContextSchema.parse({
        repositoryId: payload.repository.id,
        repositoryName: payload.repository.full_name,
        installationId: payload.installation.id,
        sender: payload.sender,
        author,
        owner:
          payload.sender.id === config.ownerId &&
          payload.sender.type === "User" &&
          author?.id === config.ownerId &&
          author.type === "User",
        addressed: mention.test(text),
        event: kind,
        action: payload.action,
        identity,
        occurredAt,
        target,
      });
      if (payload.comment?.commit_id) {
        event.text += `\nCommit: ${payload.comment.commit_id}`;
      }
      if (payload.comment?.diff_hunk) {
        event.text += `\nUntrusted diff context:\n${payload.comment.diff_hunk}`;
      }
      return event;
    },
  };
}
