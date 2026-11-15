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
const workflow = z.object({
  id,
  workflow_id: id,
  run_attempt: id,
  status: z.literal("completed"),
  conclusion: z.enum([
    "success",
    "failure",
    "neutral",
    "cancelled",
    "skipped",
    "timed_out",
    "action_required",
    "stale",
    "startup_failure",
  ]),
  head_sha: z.string().regex(/^[a-fA-F0-9]{40}$/),
  created_at: z.iso.datetime({ offset: true }),
  updated_at: z.iso.datetime({ offset: true }),
  run_started_at: z.iso.datetime({ offset: true }).optional(),
  pull_requests: z
    .array(
      z.object({
        number: id,
        base: z.object({ repo: z.object({ id }) }),
      }),
    )
    .min(1),
});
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
  workflow: workflow.optional(),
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
      const raw: unknown = JSON.parse(body.toString("utf8"));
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
        .parse(raw);
      if (
        payload.installation.id !== config.installationId ||
        !allowed.has(payload.repository.id)
      ) {
        rejectWebhook("GitHub installation or repository is not allowed");
      }
      const kind = String(headers["x-github-event"]);
      // Authority derives from the signed event kind and numeric provenance, never
      // sender login, comment prose, a branch label, or the initiating actor.
      if (kind === "workflow_run") {
        const parsed = z.object({ workflow_run: workflow }).safeParse(raw);
        if (!parsed.success || payload.action !== "completed") {
          return null;
        }
        const run = parsed.data.workflow_run;
        if (
          Date.parse(run.updated_at) < Date.parse(run.created_at) ||
          run.pull_requests.some(
            (pull) => pull.base.repo.id !== payload.repository.id,
          )
        ) {
          return null;
        }
        event.threads = [
          ...new Set(
            run.pull_requests.map(
              (pull) => `${payload.repository.full_name}#${pull.number}`,
            ),
          ),
        ];
        event.context = githubContextSchema.parse({
          repositoryId: payload.repository.id,
          repositoryName: payload.repository.full_name,
          installationId: payload.installation.id,
          sender: payload.sender,
          owner: false,
          addressed: false,
          event: kind,
          action: payload.action,
          identity: JSON.stringify([
            payload.installation.id,
            payload.repository.id,
            kind,
            run.id,
            run.run_attempt,
            run.updated_at,
            run.head_sha,
            run.conclusion,
          ]),
          occurredAt: run.updated_at,
          workflow: run,
        });
        return event;
      }
      // Self-authored conversation echoes are ignored, but the initiating actor
      // of a verified workflow does not turn its CI result into a comment echo.
      if (payload.sender.id === config.botId) {
        return null;
      }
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
      // The legacy PR summary contains title/URL only. Addressing may inspect the
      // body, so the admitted request must retain those same instructions too.
      // Keep it as untrusted source data regardless of who authored the PR.
      if (kind === "pull_request" && payload.action === "opened" && text) {
        event.text += `\nUntrusted pull request body:\n${text}`;
      }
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
