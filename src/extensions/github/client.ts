import { z } from "zod";
import {
  annotationSchema,
  boundedLog,
  checkSchema,
  jobSchema,
  logLocation,
  pageQuery,
  pageResult,
  pullDetailsSchema,
  runSchema,
  statusSchema,
  type GitHubPage,
  type GitHubPageResult,
  type GitHubLog,
} from "./diagnostics.ts";
import type { ConversationTarget } from "./conversation.ts";

const repositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  default_branch: z.string().min(1),
});
export type GitHubRepository = z.infer<typeof repositorySchema>;
const pullSchema = z.object({
  number: z.number().int().positive(),
  html_url: z.string().url(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean(),
  node_id: z.string().min(1),
  head: z.object({
    ref: z.string(),
    repo: z.object({ id: z.number() }).nullable(),
  }),
  base: z.object({ ref: z.string() }),
});
export type GitHubPull = z.infer<typeof pullSchema>;

export interface GitHubEndpoint {
  readonly upstream: string;
  readonly headers: Readonly<Record<string, string>>;
}
export interface GitHubEndpoints {
  get(name: string): GitHubEndpoint | undefined;
}

export function githubEndpoint(
  endpoints: GitHubEndpoints,
  name: "github" | "github-git",
): GitHubEndpoint {
  const endpoint = endpoints.get(name);
  if (!endpoint) {
    throw new Error(
      `GitHub: the owner has not configured the ${name} egress endpoint`,
    );
  }
  return endpoint;
}

export function endpointSecrets(endpoint: GitHubEndpoint): string[] {
  return Object.values(endpoint.headers)
    .flatMap((value) => {
      const scheme = /^[A-Za-z]+ (.+)$/.exec(value);
      return scheme ? [value, scheme[1]] : [value];
    })
    .sort((left, right) => right.length - left.length);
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

  private api(): {
    upstream: string;
    headers: Record<string, string>;
    secrets: string[];
  } {
    const endpoint = githubEndpoint(this.endpoints, "github");
    return {
      secrets: endpointSecrets(endpoint),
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

  async repositories(signal?: AbortSignal): Promise<GitHubRepository[]> {
    const repositories: GitHubRepository[] = [];
    for (let page = 1; ; page++) {
      const result = z
        .array(repositorySchema)
        .parse(
          await this.request(
            `/user/repos?affiliation=owner,collaborator,organization_member&per_page=100&page=${page}`,
            signal,
          ),
        );
      repositories.push(...result);
      if (result.length < 100) {
        return repositories;
      }
    }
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

  async pull(
    repository: GitHubRepository,
    number: number,
    signal?: AbortSignal,
  ): Promise<z.infer<typeof pullDetailsSchema>> {
    const pull = pullDetailsSchema.parse(
      await this.request(
        `/repos/${repository.full_name}/pulls/${number}`,
        signal,
      ),
    );
    if (pull.number !== number) {
      throw new Error("GitHub returned a different pull request");
    }
    return pull;
  }

  async checks(
    repository: GitHubRepository,
    sha: string,
    page: GitHubPage,
    signal?: AbortSignal,
  ): Promise<GitHubPageResult<z.infer<typeof checkSchema>>> {
    const result = z
      .object({
        total_count: z.number(),
        check_runs: z.array(checkSchema).max(page.perPage),
      })
      .parse(
        await this.request(
          `/repos/${repository.full_name}/commits/${sha}/check-runs?${pageQuery(page)}`,
          signal,
        ),
      );
    return pageResult(result.check_runs, page, result.total_count);
  }

  async annotations(
    repository: GitHubRepository,
    check: number,
    page: GitHubPage,
    signal?: AbortSignal,
  ): Promise<GitHubPageResult<z.infer<typeof annotationSchema>>> {
    const items = z
      .array(annotationSchema)
      .max(page.perPage)
      .parse(
        await this.request(
          `/repos/${repository.full_name}/check-runs/${check}/annotations?${pageQuery(page)}`,
          signal,
        ),
      );
    return pageResult(items, page);
  }

  async statuses(
    repository: GitHubRepository,
    sha: string,
    page: GitHubPage,
    signal?: AbortSignal,
  ): Promise<GitHubPageResult<z.infer<typeof statusSchema>>> {
    const items = z
      .array(statusSchema)
      .max(page.perPage)
      .parse(
        await this.request(
          `/repos/${repository.full_name}/commits/${sha}/statuses?${pageQuery(page)}`,
          signal,
        ),
      );
    return pageResult(items, page);
  }

  async runs(
    repository: GitHubRepository,
    sha: string | undefined,
    page: GitHubPage,
    signal?: AbortSignal,
  ): Promise<GitHubPageResult<z.infer<typeof runSchema>>> {
    const query = pageQuery(page);
    if (sha) {
      query.set("head_sha", sha);
    }
    const result = z
      .object({
        total_count: z.number(),
        workflow_runs: z.array(runSchema).max(page.perPage),
      })
      .parse(
        await this.request(
          `/repos/${repository.full_name}/actions/runs?${query}`,
          signal,
        ),
      );
    return pageResult(result.workflow_runs, page, result.total_count);
  }

  async jobs(
    repository: GitHubRepository,
    run: number,
    page: GitHubPage,
    signal?: AbortSignal,
  ): Promise<GitHubPageResult<z.infer<typeof jobSchema>>> {
    const result = z
      .object({
        total_count: z.number(),
        jobs: z.array(jobSchema).max(page.perPage),
      })
      .parse(
        await this.request(
          `/repos/${repository.full_name}/actions/runs/${run}/jobs?${pageQuery(page)}`,
          signal,
        ),
      );
    return pageResult(result.jobs, page, result.total_count);
  }

  async logs(
    repository: GitHubRepository,
    job: number,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<GitHubLog & { untrusted: boolean }> {
    const timeout = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(60_000)])
      : AbortSignal.timeout(60_000);
    try {
      const api = this.api();
      const response = await this.fetch(
        `${api.upstream}/repos/${repository.full_name}/actions/jobs/${job}/logs`,
        {
          redirect: "manual",
          headers: api.headers,
          signal: timeout,
        },
      );
      if (response.status !== 302) {
        await response.body?.cancel();
        throw new Error(`GitHub logs HTTP ${response.status}`);
      }
      const location = response.headers.get("location");
      await response.body?.cancel();
      const url = logLocation(location);
      const download = await this.fetch(url, {
        redirect: "error",
        signal: timeout,
      });
      if (!download.ok) {
        await download.body?.cancel();
        throw new Error(`GitHub logs HTTP ${download.status}`);
      }
      const result = await boundedLog(download, maxBytes);
      return {
        ...result,
        text: api.secrets.reduce(
          (text, secret) => text.split(secret).join("[REDACTED]"),
          result.text,
        ),
        untrusted: true,
      };
    } catch {
      throw new Error(
        "GitHub: unable to retrieve job logs; check the bot account's Actions access, job ID, and log retention (or retry if unavailable)",
      );
    }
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

  async lookupWorkPull(
    repository: GitHubRepository,
    branch: string,
    signal?: AbortSignal,
  ): Promise<GitHubPull | undefined> {
    const owner = repository.full_name.split("/")[0];
    const query = new URLSearchParams({
      state: "all",
      head: `${owner}:${branch}`,
      per_page: "100",
    });
    const pulls = z
      .array(pullSchema)
      .parse(
        await this.request(
          `/repos/${repository.full_name}/pulls?${query}`,
          signal,
        ),
      );
    const existing = pulls.find(
      (pull) =>
        pull.head.ref === branch && pull.head.repo?.id === repository.id,
    );
    return existing;
  }

  async workPull(
    repository: GitHubRepository,
    branch: string,
    base: string,
    title: string,
    body: string,
    signal?: AbortSignal,
  ): Promise<GitHubPull> {
    const existing = await this.lookupWorkPull(repository, branch, signal);
    if (existing && (existing.state !== "open" || existing.base.ref !== base)) {
      throw new Error(
        "GitHub: the branch's PR is closed or has a different base; push a new branch",
      );
    }
    const pull =
      existing ??
      pullSchema.parse(
        await this.request(`/repos/${repository.full_name}/pulls`, signal, {
          head: branch,
          base,
          title,
          body,
          draft: false,
        }),
      );
    if (pull.draft) {
      const result = await this.request("/graphql", signal, {
        query:
          "mutation Ready($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { isDraft } } }",
        variables: { id: pull.node_id },
      });
      z.object({
        data: z.object({
          markPullRequestReadyForReview: z.object({
            pullRequest: z.object({ isDraft: z.literal(false) }),
          }),
        }),
      }).parse(result);
    }
    return { ...pull, draft: false };
  }
}
