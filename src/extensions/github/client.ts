import { z } from "zod";
import type { ConversationTarget } from "./conversation.ts";

const repositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
});
export type GitHubRepository = z.infer<typeof repositorySchema>;
export interface GitHubEndpoint {
  readonly upstream: string;
  readonly headers: Readonly<Record<string, string>>;
}
export interface GitHubEndpoints {
  get(name: string): GitHubEndpoint | undefined;
}

export class GitHubClient {
  private readonly endpoints: GitHubEndpoints;
  private readonly fetch: typeof globalThis.fetch;
  constructor(options: {
    endpoints: GitHubEndpoints;
    fetch?: typeof globalThis.fetch;
  }) {
    this.endpoints = options.endpoints;
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  private api(): { upstream: string; headers: Record<string, string> } {
    const endpoint = this.endpoints.get("github");
    if (!endpoint) {
      throw new Error(
        "GitHub: the owner has not configured the github egress endpoint",
      );
    }
    return {
      upstream: endpoint.upstream.replace(/\/+$/, ""),
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "kaeno-github",
        ...endpoint.headers,
      },
    };
  }

  private async request(
    path: string,
    signal: AbortSignal | undefined,
    body?: unknown,
  ): Promise<unknown> {
    const api = this.api();
    const response = await this.fetch(`${api.upstream}${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: { ...api.headers, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(60_000)])
        : AbortSignal.timeout(60_000),
    }).catch(() => {
      throw new Error(
        "GitHub: request failed or timed out; retry or check the github endpoint",
      );
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `GitHub API HTTP ${response.status}; check the bot account's repository access and the github endpoint's token`,
      );
    }
    return response.json().catch(() => {
      throw new Error("GitHub: invalid API response");
    });
  }

  async repository(
    id: number,
    signal?: AbortSignal,
  ): Promise<GitHubRepository> {
    const repository = repositorySchema.parse(
      await this.request(`/repositories/${id}`, signal),
    );
    if (repository.id !== id) {
      throw new Error("GitHub returned a different repository");
    }
    return repository;
  }

  async conversationComment(
    repository: GitHubRepository,
    target: ConversationTarget,
    body: string,
    marker: string,
    botId: number,
    reconcileOnly: boolean,
    beforeCreate: () => Promise<void>,
  ): Promise<{ id: number; html_url: string }> {
    const id = z.number().int().positive().safe();
    const schema = z.object({
      id,
      html_url: z.string().url(),
      body: z.string().nullish(),
      user: z.object({ id }),
      in_reply_to_id: id.optional(),
    });
    const base = `/repos/${repository.full_name}`;
    let list: string;
    let post: string;
    if (target.kind === "issue-comment") {
      const number = id.parse(target.issue);
      await this.request(`${base}/issues/${number}`, undefined);
      list = post = `${base}/issues/${number}/comments`;
    } else {
      const number = id.parse(target.pullRequest);
      const rootId = id.parse(target.rootCommentId);
      const pull = z
        .object({ number: id, state: z.literal("open") })
        .parse(await this.request(`${base}/pulls/${number}`, undefined));
      if (pull.number !== number) {
        throw new Error("GitHub returned a different pull request");
      }
      const root = z
        .object({
          id,
          in_reply_to_id: id.optional(),
          pull_request_url: z.string(),
        })
        .parse(
          await this.request(`${base}/pulls/comments/${rootId}`, undefined),
        );
      if (
        root.id !== rootId ||
        root.in_reply_to_id !== undefined ||
        root.pull_request_url !==
          `${this.api().upstream}${base}/pulls/${number}`
      ) {
        throw new Error(
          "GitHub review destination is not the verified root of this pull request",
        );
      }
      list = `${base}/pulls/${number}/comments`;
      post = `${list}/${rootId}/replies`;
    }
    const text = `${body}\n\n${marker}`;
    for (let page = 1; ; page++) {
      const comments = z
        .array(schema)
        .parse(
          await this.request(`${list}?per_page=100&page=${page}`, undefined),
        );
      const existing = comments.find(
        (comment) =>
          comment.user.id === botId &&
          comment.body === text &&
          (target.kind === "issue-comment" ||
            comment.in_reply_to_id === target.rootCommentId),
      );
      if (existing) {
        return { id: existing.id, html_url: existing.html_url };
      }
      if (comments.length < 100) {
        break;
      }
    }
    if (reconcileOnly) {
      throw new Error(
        "GitHub delivery uncertain: a previous attempt may have posted without a verified receipt; reconcile manually",
      );
    }
    await beforeCreate();
    const created = schema.parse(
      await this.request(post, undefined, { body: text }),
    );
    if (created.user.id !== botId) {
      throw new Error(
        "GitHub delivery author does not match the configured bot identity",
      );
    }
    return { id: created.id, html_url: created.html_url };
  }
}
