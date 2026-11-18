import { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  defineTask,
  defineExtension,
  type ConversationId,
  MemoryStorage,
  type JsonObject,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { expect, it, vi } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import { ConversationBindings } from "../../src/core/conversation/index.ts";
import { githubChannel } from "../../src/channels/github/index.ts";
import { WorkScope } from "../../src/core/work/index.ts";
import { TicketRef } from "../../src/core/router/index.ts";
import {
  githubBinding,
  githubExtension,
  HostGit,
  type RepositoryTransport,
} from "../../src/extensions/github/index.ts";

const execute = promisify(execFile);
const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ format: "pem", type: "pkcs8" })
  .toString();
async function git(path: string, ...args: string[]) {
  const result = await execute("git", ["-C", path, ...args], {
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_MERGE_AUTOEDIT: "no",
    },
  });
  return result.stdout.trim();
}

async function sandboxGit(path: string, ...args: string[]) {
  const result = await execute("git", ["-C", path, ...args], {
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_MERGE_AUTOEDIT: "no",
    },
  });
  return result.stdout.trim();
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-github-git-"));
  const remote = join(directory, "remote.git");
  const initial = join(directory, "initial");
  await execute("git", ["init", "--bare", "--initial-branch=main", remote]);
  await execute("git", ["clone", remote, initial]);
  await writeFile(join(initial, "base.txt"), "base\n");
  await git(initial, "add", ".");
  await git(initial, "commit", "-m", "Initial");
  await git(initial, "push", "origin", "main");
  const repo = { id: 34, full_name: "owner/private", default_branch: "main" };
  const pulls = new Map<string, JsonObject>();
  const host = new HostGit();
  const transport: RepositoryTransport = {
    fetch: vi.fn<RepositoryTransport["fetch"]>(
      async (url, branches, token, signal) => {
        expect(url).toBe("https://github.com/owner/private.git");
        expect(token).toBe("host-only");
        return host.fetch(remote, branches, token, signal);
      },
    ),
    push: vi.fn<RepositoryTransport["push"]>(
      async (_url, branch, bundle, sha, token, signal) =>
        host.push(remote, branch, bundle, sha, token, signal),
    ),
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/access_tokens")) {
      expect(JSON.parse(String(init?.body))).toEqual({ repository_ids: [34] });
      return Response.json({ token: "host-only" });
    }
    if (url.pathname === "/repositories/34") {
      return Response.json(repo);
    }
    if (url.pathname === "/repos/owner/private/pulls") {
      if (init?.method === "POST") {
        const args = JSON.parse(String(init.body));
        const number = pulls.size + 75;
        const pull = {
          number,
          node_id: `PR_${number}`,
          html_url: `https://github.com/owner/private/pull/${number}`,
          state: "open",
          draft: false,
          head: { ref: args.head, repo },
          base: { ref: args.base },
        };
        pulls.set(args.head, pull);
        return Response.json(pull);
      }
      const branch = url.searchParams.get("head")?.replace(/^owner:/, "");
      return Response.json(
        branch && pulls.has(branch) ? [pulls.get(branch)] : [],
      );
    }
    const match = /^\/repos\/owner\/private\/pulls\/(\d+)$/.exec(url.pathname);
    if (match) {
      const pull = [...pulls.values()].find(
        (value) => value.number === Number(match[1]),
      );
      return Response.json(pull ?? {}, { status: pull ? 200 : 404 });
    }
    throw new Error(`Unexpected GitHub request ${url.pathname}`);
  });
  const extension = githubExtension({
    appId: "123",
    installationId: 12,
    privateKey,
    fetch,
    transport,
  });
  const secret = "github-publication-test-secret-long-enough";
  const channel = githubChannel({
    installationId: 12,
    repositoryIds: [34],
    ownerId: 7,
    botId: 42,
    botLogin: "bot-kaeno",
    secret,
    transport: {
      send: async () => ({ externalId: "ack", url: "https://github.com/ack" }),
    },
  });
  const ancestryTask = defineTask<
    { parent: JsonObject },
    { phase: "run" },
    null
  >({
    name: "test.publication-parent",
    version: 1,
    initial: () => ({ phase: "run" }),
    phases: {
      run: async (_task, runtime, taskContext) => {
        await runtime.commit(
          () => ({
            status: "terminal",
            outcome: { status: "completed", result: null },
          }),
          taskContext,
        );
      },
    },
    abort: async () => {},
  });
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    work: {
      setup: {
        model: { provider: "faux", modelId: "faux-1" },
        instructions: "WORKER",
        tools: [],
      },
      tools: [],
    },
    storage: new MemoryStorage(),
    models: createModels(),
    assistant: {
      model: { provider: "faux", modelId: "faux-1" },
      instructions: "Test",
    },
    channels: [channel],
    extensions: [
      extension.runtime,
      {
        durable: defineExtension({
          name: "test-ancestry",
          tasks: [ancestryTask],
        }),
      },
    ],
  });
  const follow = vi.fn<typeof core.followThread>(async () => true);
  core.followThread = follow;
  await extension.runtime.start?.(core, new AbortController().signal);
  let next = 0;
  async function worker(
    ticket = "k1",
    assigned = true,
    parent?: ConversationId,
  ) {
    const conversation = await core.harness.createConversation(
      { ownership: { kind: "ownerless" } },
      context,
    );
    await core.harness.commit(async (tx) => {
      (await tx.doc(TicketRef, conversation.id)).ticket = parent
        ? null
        : ticket;
      (await tx.doc(ConversationBindings, conversation.id)).bindings = assigned
        ? [{ ...githubBinding(12) }]
        : [];
    }, context);
    if (parent) {
      await core.harness.commit(async (tx) => {
        const workId = await tx.createTask(
          ancestryTask,
          { parent: { kind: "work", conversationId: parent } },
          {
            ownership: { kind: "conversation" },
            conversationId: conversation.id,
          },
        );
        (await tx.doc(WorkScope, conversation.id)).workId = workId;
      }, context);
    }
    const cwd = join(directory, `worker-${++next}`);
    await mkdir(cwd);
    const env = new NodeExecutionEnv({ cwd });
    async function call(name: string, args: JsonObject = {}) {
      const memo = new Map<string, unknown>();
      const api: ToolExecutionApi = Object.assign(Object.create(null), {
        conversationId: conversation.id,
        env,
        snapshot: core.harness.snapshot.bind(core.harness),
        commit: core.harness.commit.bind(core.harness),
        memo: async (key: string, candidate: unknown, _context?: unknown) => {
          if (_context === undefined) {
            return memo.get(key);
          }
          if (!memo.has(key)) {
            memo.set(key, candidate);
          }
          return memo.get(key);
        },
      });
      const tool = extension.runtime.durable.tools?.find(
        (value) => value.name === name,
      );
      if (!tool) {
        throw new Error(`Missing tool ${name}`);
      }
      const result = await tool.execute(
        { repository: 34, ...args },
        api,
        context,
      );
      const content = result.content?.[0];
      if (content?.type !== "text") {
        throw new Error("Missing text result");
      }
      expect(content.text).not.toContain("host-only");
      return JSON.parse(content.text);
    }
    return {
      id: conversation.id,
      path: join(cwd, ".kaeno-github/34"),
      call,
      git: (...args: string[]) =>
        sandboxGit(join(cwd, ".kaeno-github/34"), ...args),
      async commit(file: string, value: string, message = "change") {
        await writeFile(join(cwd, ".kaeno-github/34", file), value);
        await sandboxGit(join(cwd, ".kaeno-github/34"), "add", ".");
        await sandboxGit(
          join(cwd, ".kaeno-github/34"),
          "commit",
          "--quiet",
          "-m",
          message,
        );
      },
      push: (branch: string) => call("github_push", { branch }),
    };
  }
  async function externalPull(number = 104) {
    const branch = `human/feature-${number}`;
    await git(initial, "push", "origin", `HEAD:refs/heads/${branch}`);
    const sha = await git(initial, "rev-parse", "HEAD");
    const pull = {
      number,
      node_id: `PR_${number}`,
      title: "Human PR",
      html_url: `https://github.com/owner/private/pull/${number}`,
      state: "open",
      merged: false,
      draft: false,
      head: { ref: branch, sha, repo },
      base: { ref: "main", sha, repo },
    };
    pulls.set(branch, pull);
    return pull;
  }
  async function mention(
    number: number,
    key = "owner-mention",
    options: {
      owner?: boolean;
      addressed?: boolean;
      isPull?: boolean;
    } = {},
  ) {
    const sender = {
      id: options.owner === false ? 8 : 7,
      login: "author",
      type: "User",
    };
    const payload = {
      action: "created",
      sender,
      installation: { id: 12 },
      repository: { id: 34, full_name: "owner/private" },
      issue: {
        title: "PR mention",
        html_url: `https://github.com/owner/private/issues/${number}`,
        number,
        user: sender,
        ...(options.isPull === false
          ? {}
          : {
              pull_request: { url: `https://api.github.com/pulls/${number}` },
            }),
      },
      comment: {
        id: 55,
        body:
          options.addressed === false ? "Please fix" : "@bot-kaeno please fix",
        user: sender,
        html_url: `https://github.com/owner/private/issues/${number}#55`,
        updated_at: "2026-04-01T12:00:00Z",
      },
    };
    const body = Buffer.from(JSON.stringify(payload));
    const event = channel.source.adapter.read(
      {
        "x-github-delivery": key,
        "x-github-event": "issue_comment",
        "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
      },
      body,
    );
    if (!event) {
      throw new Error("Missing event");
    }
    return core.harness.commit(async (tx) => {
      const draft = await channel.source.admit(tx, event, {
        key,
        source: "github",
        threads: event.threads.map((thread) => `github:${thread}`),
        actor: event.actor,
        content: event.text,
      });
      if (!draft) {
        throw new Error("Missing draft");
      }
      return core.router.receive(tx, draft);
    }, context);
  }
  async function accept(trigger: string) {
    return core.harness.commit(
      (tx) =>
        core.router.accept(tx, {
          trigger,
          title: "Fix PR",
          ack: "Working on it",
        }),
      context,
    );
  }
  async function ownerCommit(branch: string, file: string, value: string) {
    await git(initial, "fetch", "origin", branch);
    await git(initial, "checkout", "--quiet", "-B", branch, "FETCH_HEAD");
    await writeFile(join(initial, file), value);
    await git(initial, "add", ".");
    await git(initial, "commit", "--quiet", "-m", "Owner change");
    await git(
      initial,
      "push",
      "--quiet",
      "origin",
      `HEAD:refs/heads/${branch}`,
    );
    return git(initial, "rev-parse", "HEAD");
  }
  return {
    core,
    ownerCommit,
    worker,
    externalPull,
    mention,
    accept,
    channel,
    remote,
    pulls,
    follow,
    transport,
    extension,
    close: async () => {
      await core.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

async function tagged(
  fixtureState: Awaited<ReturnType<typeof fixture>>,
  number: number,
  key: string,
  isPull = true,
) {
  return fixtureState.accept(
    (await fixtureState.mention(number, key, { isPull })).id,
  );
}

async function quietRouter(fixtureState: Awaited<ReturnType<typeof fixture>>) {
  await fixtureState.core.router.idle();
  vi.spyOn(fixtureState.core.router, "schedulePump").mockImplementation(
    () => {},
  );
}

it("pushes the worker's own commits and keeps a conflict-resolving merge of main", async () => {
  const fixtureState = await fixture();
  try {
    const worker = await fixtureState.worker();
    expect(await worker.call("github_checkout")).toMatchObject({
      path: worker.path,
      branch: "main",
      defaultBranch: "main",
    });
    await worker.git("switch", "--quiet", "-c", "kaeno/fix");
    await worker.commit("base.txt", "worker\n", "fix: worker change");
    const first = await worker.push("kaeno/fix");
    expect(first.sha).toBe(await worker.git("rev-parse", "HEAD"));
    expect(
      await git(
        fixtureState.remote,
        "log",
        "-1",
        "--format=%an <%ae>|%s",
        first.sha,
      ),
    ).toBe("kaeno <bot@kaeno.io>|fix: worker change");

    const main = await fixtureState.ownerCommit("main", "base.txt", "owner\n");
    expect(
      await worker.call("github_fetch", { branches: ["main"] }),
    ).toMatchObject({ heads: { "origin/main": main } });
    await expect(worker.git("merge", "origin/main")).rejects.toThrow();
    await writeFile(join(worker.path, "base.txt"), "worker and owner\n");
    await worker.git("add", "base.txt");
    await worker.git("commit", "--quiet", "--no-edit");
    const merged = await worker.push("kaeno/fix");
    expect(merged.sha).toBe(await worker.git("rev-parse", "HEAD"));
    expect(
      await git(fixtureState.remote, "rev-parse", "refs/heads/kaeno/fix"),
    ).toBe(merged.sha);
    expect(
      await git(
        fixtureState.remote,
        "rev-list",
        "--parents",
        "-n1",
        merged.sha,
      ),
    ).toBe(`${merged.sha} ${first.sha} ${main}`);
    expect(await worker.git("rev-parse", "origin/kaeno/fix")).toBe(merged.sha);
    expect(await worker.push("kaeno/fix")).toMatchObject({ sha: merged.sha });

    const pull = await worker.call("github_pull_request", {
      branch: "kaeno/fix",
      title: "Fix",
      body: "Tested",
    });
    expect(pull).toMatchObject({
      number: 75,
      thread: "github:owner/private#75",
      following: true,
      draft: false,
    });
    expect(fixtureState.follow).toHaveBeenCalledWith(
      expect.anything(),
      worker.id,
      "github:owner/private#75",
    );
    expect(
      await worker.call("github_pull_request", {
        branch: "kaeno/fix",
        title: "Again",
        body: "Tested",
      }),
    ).toMatchObject({ number: 75 });
    expect(fixtureState.pulls.size).toBe(1);
  } finally {
    await fixtureState.close();
  }
});

it("rejects a non-fast-forward push until the worker integrates the remote branch", async () => {
  const fixtureState = await fixture();
  try {
    const worker = await fixtureState.worker();
    await worker.call("github_checkout");
    await worker.git("switch", "--quiet", "-c", "kaeno/shared");
    await worker.commit("worker.txt", "one\n");
    await worker.push("kaeno/shared");
    const owner = await fixtureState.ownerCommit(
      "kaeno/shared",
      "owner.txt",
      "owner\n",
    );
    await worker.commit("worker.txt", "two\n");
    await expect(worker.push("kaeno/shared")).rejects.toThrow("push rejected");
    await worker.call("github_fetch", { branches: ["kaeno/shared"] });
    await worker.git("merge", "--quiet", "--no-edit", "origin/kaeno/shared");
    const pushed = await worker.push("kaeno/shared");
    expect(
      await git(
        fixtureState.remote,
        "merge-base",
        "--is-ancestor",
        owner,
        pushed.sha,
      ),
    ).toBe("");
    await expect(
      worker.call("github_fetch", { branches: ["missing"] }),
    ).rejects.toThrow();
  } finally {
    await fixtureState.close();
  }
});

it("pushes only to the caller's kaeno/ branches and to PRs its ticket was asked about", async () => {
  const fixtureState = await fixture();
  try {
    await quietRouter(fixtureState);
    const pull = await fixtureState.externalPull();
    const ticket = await tagged(fixtureState, pull.number, "mention");
    const worker = await fixtureState.worker(ticket);
    await worker.call("github_checkout", { branch: pull.head.ref });
    expect(await worker.git("branch", "--show-current")).toBe(pull.head.ref);
    await expect(worker.push("main")).rejects.toThrow("default branch");
    await worker.git("branch", "feature");
    await expect(worker.push("feature")).rejects.toThrow("kaeno/");
    await expect(
      worker.call("github_pull_request", {
        branch: pull.head.ref,
        title: "Fix",
        body: "Tested",
      }),
    ).rejects.toThrow("push the branch before");

    await worker.commit("fix.txt", "fixed\n");
    const pushed = await worker.push(pull.head.ref);
    expect(
      await git(
        fixtureState.remote,
        "rev-parse",
        `refs/heads/${pull.head.ref}`,
      ),
    ).toBe(pushed.sha);
    expect(
      (await fixtureState.core.router.ticket(ticket, context)).followed,
    ).toContain("github:owner/private#104");
    expect(
      await worker.call("github_pull_request", {
        branch: pull.head.ref,
        title: "Fix",
        body: "Tested",
      }),
    ).toMatchObject({ number: 104 });
    expect(fixtureState.pulls.size).toBe(1);

    const child = await fixtureState.worker(ticket, true, worker.id);
    await child.call("github_checkout", { branch: pull.head.ref });
    await child.commit("child.txt", "child\n");
    await child.push(pull.head.ref);

    const untagged = await fixtureState.worker(
      await tagged(fixtureState, 15, "issue", false),
    );
    await untagged.call("github_checkout", { branch: pull.head.ref });
    await untagged.git("fetch", "--quiet", fixtureState.remote, pull.head.ref);
    await untagged.git("reset", "--quiet", "--hard", "FETCH_HEAD");
    await untagged.commit("rival.txt", "rival\n");
    await expect(untagged.push(pull.head.ref)).rejects.toThrow(
      "belongs to another ticket",
    );
    await untagged.git("switch", "--quiet", "-c", "kaeno/rival");
    await untagged.push("kaeno/rival");
    await expect(worker.push("kaeno/rival")).rejects.toThrow(
      "belongs to another ticket",
    );

    await fixtureState.core.harness.commit(
      (tx) => fixtureState.core.router.stopTicket(tx, ticket, "owner", "Done"),
      context,
    );
    const next = await fixtureState.worker(
      await tagged(fixtureState, 104, "next"),
    );
    await next.call("github_checkout", { branch: pull.head.ref });
    await next.commit("next.txt", "next\n");
    await next.push(pull.head.ref);
  } finally {
    await fixtureState.close();
  }
});
