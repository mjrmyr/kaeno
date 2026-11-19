import { Type } from "@earendil-works/pi-ai";
import {
  defineDoc,
  defineExtension,
  defineTool,
  section,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable";
import { getOrThrow } from "@earendil-works/pi-durable/env";
import type { Context } from "@earendil-works/chord";
import { z } from "zod";
import { readBinding, type Kaeno } from "../../core/application/index.ts";
import type {
  AgentExtension,
  InstalledExtension,
} from "../contributions/index.ts";
import { githubRepositoryReader } from "./definitions.ts";
import {
  GITHUB_EXTENSION,
  githubPrompt,
  githubBinding,
  readGitHubInstallation,
} from "./access.ts";
import { GitHubClient, type GitHubRepository } from "./client.ts";
import { githubReadTools, GITHUB_READ_TOOLS } from "./read-tools.ts";
import { HostGit, type RepositoryTransport } from "./git.ts";
import {
  exportBranch,
  importBranches,
  installCheckout,
  workspaceGit,
} from "./workspace.ts";

const branchSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (branch) =>
      !/[\s~^:?*[\\]/.test(branch) &&
      [...branch].every(
        (character) =>
          character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
      ) &&
      !branch.includes("..") &&
      !branch.includes("@{") &&
      branch
        .split("/")
        .every(
          (part) =>
            part.length > 0 &&
            !part.startsWith(".") &&
            !part.endsWith(".") &&
            !part.endsWith(".lock"),
        ),
    "Invalid branch name",
  );
type BranchOwner = { ticket: string } | { conversation: string };
const Branches = defineDoc<{ owners: Record<string, BranchOwner> }>({
  kind: "kaeno.github-branches",
  version: 1,
  scope: "session",
  initial: () => ({ owners: {} }),
});

export interface GitHubExtensionOptions {
  appId: string;
  privateKey: string;
  installationId: number;
  fetch?: typeof globalThis.fetch;
  transport?: RepositoryTransport;
}

function text(value: unknown): { content: [{ type: "text"; text: string }] } {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

export function githubExtension(): InstalledExtension;
export function githubExtension(
  options: GitHubExtensionOptions,
): AgentExtension;
export function githubExtension(
  options?: GitHubExtensionOptions,
): InstalledExtension {
  const publicReader = { name: "github", ...githubRepositoryReader() };
  if (!options) {
    return { definitionReaders: [publicReader] };
  }
  const installationId = z
    .number()
    .int()
    .positive()
    .parse(options.installationId);
  const client = new GitHubClient(options);
  const transport = options.transport ?? new HostGit();
  let followThread: Kaeno["followThread"] | undefined;
  let ticketOf: Kaeno["ticketOf"] | undefined;
  let router: Kaeno["router"] | undefined;
  async function ownerOf(
    api: ToolExecutionApi,
    context: Context,
  ): Promise<BranchOwner> {
    const ticket = await api.commit(
      async (tx) => ticketOf?.(tx, api.conversationId),
      context,
    );
    return ticket ? { ticket } : { conversation: String(api.conversationId) };
  }
  function sameOwner(stored: BranchOwner | undefined, caller: BranchOwner) {
    return JSON.stringify(stored) === JSON.stringify(caller);
  }
  async function claimable(current: BranchOwner | undefined, context: Context) {
    if (!current) {
      return true;
    }
    if (!("ticket" in current)) {
      return false;
    }
    return (await router?.ticket(current.ticket, context))?.status === "ended";
  }
  async function adoptable(
    token: string,
    repository: GitHubRepository,
    owner: BranchOwner,
    branch: string,
    context: Context,
  ) {
    if (branch.startsWith("kaeno/")) {
      return undefined;
    }
    const record =
      "ticket" in owner
        ? await router?.ticket(owner.ticket, context)
        : undefined;
    const pull = await client.lookupWorkPull(
      token,
      repository,
      branch,
      context.abortSignal,
    );
    const thread = `github:${repository.full_name}#${pull?.number}`;
    if (
      !record ||
      pull?.state !== "open" ||
      ![record.replyThread, record.ownThread, ...record.followed].includes(
        thread,
      )
    ) {
      throw new Error(
        "GitHub: push to a kaeno/ branch, or to the head branch of an open PR this ticket was asked about",
      );
    }
    return thread;
  }
  async function claimBranch(
    api: ToolExecutionApi,
    token: string,
    repository: GitHubRepository,
    branch: string,
    context: Context,
  ) {
    if (branch === repository.default_branch) {
      throw new Error("GitHub: pushing to the default branch is not allowed");
    }
    const owner = await ownerOf(api, context);
    const key = `${repository.id}:${branch}`;
    const current = (await api.snapshot(Branches, context))?.owners[key];
    if (sameOwner(current, owner)) {
      return;
    }
    if (!(await claimable(current, context))) {
      throw new Error("GitHub: branch belongs to another ticket");
    }
    const thread = await adoptable(token, repository, owner, branch, context);
    await api.commit(async (tx) => {
      const doc = await tx.doc(Branches);
      const stored = doc.owners[key];
      if (stored && !sameOwner(stored, current ?? owner)) {
        throw new Error("GitHub: branch ownership changed; retry");
      }
      doc.owners[key] = owner;
      if ("ticket" in owner && thread) {
        await router?.follow(tx, owner.ticket, thread);
      }
    }, context);
  }
  async function tokenFor(
    api: ToolExecutionApi,
    context: Context,
    repositoryId?: number,
  ): Promise<string> {
    const assigned = readGitHubInstallation(
      await readBinding(api, api.conversationId, GITHUB_EXTENSION, context),
    );
    if (assigned !== installationId) {
      throw new Error("GitHub: this installation is not assigned");
    }
    return client.token(installationId, repositoryId, context.abortSignal);
  }

  async function target(
    api: ToolExecutionApi,
    repositoryId: number,
    context: Context,
  ) {
    const env = api.env;
    if (!env) {
      throw new Error("GitHub tools require a worker execution environment");
    }
    const token = await tokenFor(api, context, repositoryId);
    const repository = await client.repository(
      token,
      repositoryId,
      context.abortSignal,
    );
    const root = getOrThrow(await env.absolutePath(".kaeno-github", context));
    return {
      env,
      token,
      repository,
      remote: `https://github.com/${repository.full_name}.git`,
      path: `${root}/${repositoryId}`,
    };
  }

  const list = defineTool({
    name: "github_list_repositories",
    description:
      "Discover GitHub repositories currently accessible through your assigned GitHub App installation. Does not grant access.",
    parameters: Type.Object({}),
    replay: "safe",
    executionMode: "sequential",
    execute: async (_args, api, context) => {
      const token = await tokenFor(api, context);
      return text(await client.repositories(token, context.abortSignal));
    },
  });
  const checkout = defineTool({
    name: "github_checkout",
    description:
      "Clone an authorized repository into your sandbox with branch checked out (default branch if omitted) and origin/* remote-tracking refs. Commits use the kaeno Git identity. If the checkout already exists, only fetches the branch into origin/<branch>. Returns its path.",
    parameters: Type.Object({
      repository: Type.Integer({ minimum: 1 }),
      branch: Type.Optional(Type.String({ maxLength: 200 })),
    }),
    replay: "safe",
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const { env, token, repository, remote, path } = await target(
        api,
        args.repository,
        context,
      );
      const branch = branchSchema.parse(
        args.branch ?? repository.default_branch,
      );
      const fetched = await transport.fetch(
        remote,
        [branch],
        token,
        context.abortSignal,
      );
      const existing = getOrThrow(await env.exists(path, context));
      if (existing) {
        await importBranches(env, path, fetched.bundle, context);
      } else {
        await installCheckout(
          env,
          path,
          remote,
          fetched.bundle,
          branch,
          context,
        );
      }
      return text({
        repository: repository.full_name,
        path,
        branch,
        sha: fetched.heads[branch],
        defaultBranch: repository.default_branch,
        ...(existing
          ? {
              note: `Checkout already existed; fetched origin/${branch} without changing files or HEAD.`,
            }
          : {}),
      });
    },
  });
  const fetchBranches = defineTool({
    name: "github_fetch",
    description:
      "Fetch branches of a checked-out repository into its origin/<branch> remote-tracking refs, like git fetch. Does not change files or HEAD.",
    parameters: Type.Object({
      repository: Type.Integer({ minimum: 1 }),
      branches: Type.Array(Type.String({ maxLength: 200 }), {
        minItems: 1,
        maxItems: 20,
      }),
    }),
    replay: "safe",
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const { env, token, repository, remote, path } = await target(
        api,
        args.repository,
        context,
      );
      if (!getOrThrow(await env.exists(path, context))) {
        throw new Error("GitHub: check out this repository before fetching");
      }
      const branches = args.branches.map((branch) =>
        branchSchema.parse(branch),
      );
      const fetched = await transport.fetch(
        remote,
        branches,
        token,
        context.abortSignal,
      );
      await importBranches(env, path, fetched.bundle, context);
      return text({
        repository: repository.full_name,
        path,
        heads: Object.fromEntries(
          Object.entries(fetched.heads).map(([branch, sha]) => [
            `origin/${branch}`,
            sha,
          ]),
        ),
      });
    },
  });
  const push = defineTool({
    name: "github_push",
    description:
      "Push a local branch of your checkout to GitHub, like git push without force. Allowed for new kaeno/ branches, branches this ticket already pushed, and head branches of open PRs this ticket was asked about. Never the default branch. A rejected push means the remote moved: github_fetch, merge or rebase, then push again.",
    parameters: Type.Object({
      repository: Type.Integer({ minimum: 1 }),
      branch: Type.String({ maxLength: 200 }),
    }),
    replay: "safe",
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const { env, token, repository, remote, path } = await target(
        api,
        args.repository,
        context,
      );
      if (!getOrThrow(await env.exists(path, context))) {
        throw new Error("GitHub: check out this repository before pushing");
      }
      const branch = branchSchema.parse(args.branch);
      await claimBranch(api, token, repository, branch, context);
      const { sha, bundle } = await exportBranch(env, path, branch, context);
      await transport.push(
        remote,
        branch,
        bundle,
        sha,
        token,
        context.abortSignal,
      );
      await workspaceGit(
        env,
        path,
        ["update-ref", `refs/remotes/origin/${branch}`, sha],
        context,
      );
      return text({ repository: repository.full_name, branch, sha });
    },
  });
  const pullRequest = defineTool({
    name: "github_pull_request",
    description:
      "Create, or reuse, the ready-for-review PR for a branch you pushed. Ticket workers automatically follow its thread, so reviews, comments, CI results and pushes wake the ticket.",
    parameters: Type.Object({
      repository: Type.Integer({ minimum: 1 }),
      branch: Type.String({ maxLength: 200 }),
      base: Type.Optional(Type.String({ maxLength: 200 })),
      title: Type.String({ minLength: 1, maxLength: 200 }),
      body: Type.String({ maxLength: 60_000 }),
    }),
    replay: "safe",
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const subscribe = followThread;
      if (!subscribe) {
        throw new Error("GitHub: integration has not started");
      }
      const token = await tokenFor(api, context, args.repository);
      const repository = await client.repository(
        token,
        args.repository,
        context.abortSignal,
      );
      const branch = branchSchema.parse(args.branch);
      const owner = await ownerOf(api, context);
      const owners = (await api.snapshot(Branches, context))?.owners ?? {};
      if (!sameOwner(owners[`${repository.id}:${branch}`], owner)) {
        throw new Error("GitHub: push the branch before opening its PR");
      }
      const pull = await client.workPull(
        token,
        repository,
        branch,
        branchSchema.parse(args.base ?? repository.default_branch),
        args.title,
        args.body,
        context.abortSignal,
      );
      const thread = `github:${repository.full_name}#${pull.number}`;
      const following = await api.commit(
        (tx) => subscribe(tx, api.conversationId, thread),
        context,
      );
      return text({
        repository: repository.full_name,
        branch,
        pullRequest: pull.html_url,
        number: pull.number,
        thread,
        following,
        draft: false,
      });
    },
  });
  return {
    definitionReaders: [
      publicReader,
      {
        name: `github-app-${installationId}`,
        ...githubRepositoryReader({
          app: {
            appId: options.appId,
            privateKey: options.privateKey,
            installationId,
          },
          host: { fetch: options.fetch },
        }),
      },
    ],
    runtime: {
      durable: defineExtension({
        name: GITHUB_EXTENSION,
        tools: [
          list,
          checkout,
          fetchBranches,
          push,
          pullRequest,
          ...githubReadTools(client, tokenFor),
        ],
        sections: [
          section(
            "github",
            async ({ conversationId, read, agent }, context) => {
              const tools = agent.tools.map((tool) => tool.name);
              const assigned = readGitHubInstallation(
                await readBinding(
                  read,
                  conversationId,
                  GITHUB_EXTENSION,
                  context,
                ),
              );
              return githubPrompt(tools, assigned === installationId);
            },
          ),
        ],
      }),
      start: async (core) => {
        followThread = core.followThread;
        ticketOf = core.ticketOf;
        router = core.router;
        return async () => {
          followThread = undefined;
          ticketOf = undefined;
          router = undefined;
        };
      },
      readOnlyTools: ["github_list_repositories", ...GITHUB_READ_TOOLS],
      validateBinding: (binding) => {
        if (readGitHubInstallation(binding) !== installationId) {
          throw new Error(
            "GitHub: saved installation does not match the configured installation",
          );
        }
      },
    },
    bind: () => {
      const { version, value } = githubBinding(installationId);
      return { version, value };
    },
  };
}
