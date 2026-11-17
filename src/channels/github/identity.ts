import { z } from "zod";
import { rejectWebhook, type WebhookAdapter } from "../webhooks/index.ts";
import { githubAdapter } from "./events.ts";
import { githubTargetSchema, type GitHubTarget } from "./ports.ts";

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
  pull_requests: z
    .array(
      z.object({
        number: id,
        base: z.object({ repo: z.object({ id }) }),
      }),
    )
    .min(1),
});
const REQUESTS = new Set(["created", "opened", "submitted"]);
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
  target: githubTargetSchema.optional(),
  workflow: workflow.optional(),
  pullRequest: id.optional(),
});
export interface GitHubIdentityConfiguration {
  installationId: number;
  repositoryIds: readonly number[];
  ownerId: number;
  botId: number;
  botLogin: string;
}
export function githubConversationAdapter(
  secret: string,
  config: GitHubIdentityConfiguration,
): WebhookAdapter {
  const described = githubAdapter(secret);
  const allowed = new Set(config.repositoryIds);
  const mention = new RegExp(
    `(^|[^A-Za-z0-9_-])@${config.botLogin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_-])`,
    "i",
  );
  return {
    read(headers, body) {
      const event = described.read(headers, body);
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
              pull_request: z.object({}).optional(),
              user: account,
              body: z.string().nullish(),
            })
            .optional(),
          pull_request: z
            .object({
              number: id,
              user: account,
              body: z.string().nullish(),
            })
            .optional(),
          comment: z
            .object({
              id,
              user: account,
              body: z.string(),
              in_reply_to_id: id.optional(),
              commit_id: z.string().optional(),
              diff_hunk: z.string().optional(),
            })
            .optional(),
          review: z
            .object({
              user: account,
              body: z.string().nullish(),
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
          workflow: run,
        });
        return event;
      }
      if (payload.sender.id === config.botId) {
        return null;
      }
      const subject =
        payload.comment ??
        payload.review ??
        payload.issue ??
        payload.pull_request;
      const author =
        kind === "pull_request" && payload.action === "synchronize"
          ? payload.sender
          : subject?.user;
      const text = subject?.body ?? "";
      const number = payload.issue?.number ?? payload.pull_request?.number;
      let target: GitHubTarget | undefined;
      if (number !== undefined) {
        target =
          kind === "pull_request_review_comment" && payload.comment
            ? {
                kind: "review-reply",
                repositoryId: payload.repository.id,
                pullRequest: number,
                rootCommentId:
                  payload.comment.in_reply_to_id ?? payload.comment.id,
              }
            : {
                kind: "issue-comment",
                repositoryId: payload.repository.id,
                issue: number,
              };
      }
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
        addressed: REQUESTS.has(payload.action) && mention.test(text),
        event: kind,
        action: payload.action,
        target,
        pullRequest:
          payload.pull_request?.number ??
          (payload.issue?.pull_request ? payload.issue.number : undefined),
      });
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
