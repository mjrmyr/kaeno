import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage as answer,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import {
  openKaeno,
  recall,
  type Kaeno,
  type Storage,
} from "../../src/core/application/index.ts";
import {
  githubChannel,
  githubConversationAdapter,
  type GitHubConversationTransport,
  type GitHubPublicationAdoption,
} from "../../src/channels/github/index.ts";
import { loadGitHub } from "../../src/host/composition/index.ts";

import { WebhookServer } from "../../src/channels/webhooks/index.ts";

const secret = "a-secret-with-at-least-thirty-two-characters";
const config = {
  installationId: 10,
  repositoryIds: [34, 35],
  ownerId: 7,
  botId: 42,
  botLogin: "kaeno[bot]",
};
const user = { id: 7, login: "owner", type: "User" };
function payload(text: string, sender = user, author = sender) {
  return {
    action: "created",
    sender,
    installation: { id: 10 },
    repository: { id: 34, full_name: "owner/private" },
    issue: {
      number: 12,
      title: "Help",
      html_url: "https://github.com/owner/private/issues/12",
      user,
    },
    comment: {
      id: 55,
      body: text,
      html_url: "https://github.com/owner/private/issues/12#55",
      user: author,
      updated_at: "2026-04-01T12:00:00Z",
    },
  };
}
function decode(
  adapter: ReturnType<typeof githubConversationAdapter>,
  value: unknown,
  kind = "issue_comment",
  delivery = "delivery-1",
) {
  const body = Buffer.from(JSON.stringify(value));
  return adapter.read(
    {
      "x-github-delivery": delivery,
      "x-github-event": kind,
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
    body,
  );
}
async function open(
  channel: ReturnType<typeof githubChannel>,
  storage: Storage = new MemoryStorage(),
  sources?: { github: "candidate" },
): Promise<Kaeno> {
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  faux.setResponses(Array.from({ length: 100 }, () => answer("Observed.")));
  const setup = {
    model: { provider: "faux", modelId: "faux-1" },
    instructions: "Assist",
    tools: [],
  };
  return openKaeno({
    storage,
    history: new DatabaseSync(":memory:"),
    models,
    assistant: setup,
    channels: [channel],
    ...(sources ? { sources } : {}),
    work: { setup, tools: [] },
  });
}
async function ingest(
  core: Kaeno,
  channel: ReturnType<typeof githubChannel>,
  value: unknown,
  delivery: string,
  kind = "issue_comment",
) {
  const event = decode(channel.source.adapter, value, kind, delivery);
  if (!event) {
    throw new Error("Unexpected ignored event");
  }
  return core.harness.commit(async (tx) => {
    const draft = await channel.source.admit(tx, event, {
      key: delivery,
      source: "github",
      threads: event.threads.map((thread) => `github:${thread}`),
      actor: event.actor,
      content: event.text,
    });
    if (!draft) {
      throw new Error("Unexpected ignored draft");
    }
    return core.router.receive(tx, draft);
  }, context);
}
const noSend: GitHubConversationTransport = {
  send: async () => ({ externalId: "1", url: "https://github.com/receipt" }),
};

it("requires signed numeric sender/content author, installation scope and bot identity", () => {
  const adapter = githubConversationAdapter(secret, config);
  const spoof = payload("@kaeno[bot] please", { ...user, id: 99 }, user);
  expect(decode(adapter, spoof)?.context).toMatchObject({
    owner: false,
    addressed: true,
  });
  expect(
    decode(
      adapter,
      payload("@kaeno[bot] please", { ...user, type: "Bot" }, user),
    )?.context,
  ).toMatchObject({ owner: false });
  const editor = payload("@kaeno[bot] please", user, { ...user, id: 99 });
  expect(decode(adapter, editor)?.context).toMatchObject({ owner: false });
  expect(
    decode(
      adapter,
      payload("echo", { id: 42, login: "renamed-bot", type: "Bot" }),
    ),
  ).toBeNull();
  expect(() =>
    decode(adapter, { ...payload("hello"), installation: { id: 999 } }),
  ).toThrow("not allowed");
  expect(() => adapter.read({}, Buffer.from("{}"))).toThrow("signature");
  for (const action of ["edited", "deleted"]) {
    expect(
      decode(adapter, { ...payload("@kaeno[bot] replace"), action }),
    ).toBeNull();
  }
  const pull = {
    number: 12,
    title: "Help",
    html_url: "https://github.com/owner/private/pull/12",
    body: "@kaeno[bot] implement this",
    user,
    head: { ref: "work", sha: "a".repeat(40) },
  };
  const opened = {
    ...payload("unused"),
    action: "opened",
    issue: undefined,
    comment: undefined,
    pull_request: pull,
  };
  expect(decode(adapter, opened, "pull_request")?.context).toMatchObject({
    owner: true,
    addressed: true,
  });
  expect(
    decode(adapter, { ...opened, action: "synchronize" }, "pull_request")
      ?.context,
  ).toMatchObject({ owner: true, addressed: false });
  const botPull = {
    ...opened,
    action: "synchronize",
    pull_request: {
      ...pull,
      user: { id: 42, login: "kaeno[bot]", type: "Bot" },
    },
  };
  expect(decode(adapter, botPull, "pull_request")?.context).toMatchObject({
    owner: true,
    addressed: false,
  });
  expect(
    decode(
      adapter,
      { ...botPull, sender: { id: 9, login: "outsider", type: "User" } },
      "pull_request",
    )?.context,
  ).toMatchObject({ owner: false });
});

it("keeps unrelated owner activity observational; stores complete body for bounded exact recall and routes addressed input", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  try {
    const observed = await ingest(
      core,
      channel,
      payload("unrelated"),
      "observation",
    );
    expect((await core.router.trigger(observed.id, context)).authority).toBe(
      "none",
    );
    expect(
      (await core.router.trigger(observed.id, context)).route,
    ).toBeUndefined();
    const body = `@kaeno[bot] ${"x".repeat(6000)} EXACT-TAIL`;
    const admitted = await ingest(core, channel, payload(body), "request");
    const trigger = await core.router.trigger(admitted.id, context);
    expect(trigger.authority).toBe("owner");
    expect(trigger.route).toEqual({
      channel: "github",
      address: JSON.stringify({
        kind: "issue-comment",
        repositoryId: 34,
        issue: 12,
      }),
    });
    expect(
      await recall(core.router, admitted.id, 5900, 1000, context),
    ).toContain("EXACT-TAIL");
    expect(await ingest(core, channel, payload(body), "request")).toMatchObject(
      { duplicate: true },
    );
  } finally {
    await core.close();
  }
});

it("keeps a candidate GitHub source's owner requests explicit and outsider activity a candidate", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel, new MemoryStorage(), {
    github: "candidate",
  });
  try {
    const requested = await ingest(
      core,
      channel,
      payload("@kaeno[bot] help"),
      "owner-request",
    );
    expect(await core.router.trigger(requested.id, context)).toMatchObject({
      authority: "owner",
      mode: "explicit",
    });
    const outsider = { id: 99, login: "owner", type: "User" };
    const observed = await ingest(
      core,
      channel,
      payload("@kaeno[bot] help", outsider),
      "outsider-request",
    );
    expect(await core.router.trigger(observed.id, context)).toMatchObject({
      authority: "none",
      mode: "candidate",
    });
  } finally {
    await core.close();
  }
});

it("resolves nested inline review comments to their signed root and pins repository aliases through rename/reuse", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  try {
    const original = payload("@kaeno[bot] change here");
    const review = {
      ...original,
      issue: undefined,
      pull_request: {
        number: 12,
        title: "Help",
        html_url: "https://github.com/owner/private/pull/12",
        user,
        head: { ref: "work", sha: "a".repeat(40) },
      },
      comment: {
        ...original.comment,
        path: "src/a.ts",
        line: 3,
        in_reply_to_id: 44,
      },
    };
    const result = await ingest(
      core,
      channel,
      review,
      "review",
      "pull_request_review_comment",
    );
    expect(
      JSON.parse(
        (await core.router.trigger(result.id, context)).route?.address ??
          "null",
      ),
    ).toMatchObject({ kind: "review-reply", rootCommentId: 44 });
    const renamed = await ingest(
      core,
      channel,
      { ...original, repository: { id: 34, full_name: "owner/renamed" } },
      "rename",
    );
    expect((await core.router.trigger(renamed.id, context)).threads).toEqual([
      "github:owner/private#12",
    ]);
    await expect(
      ingest(
        core,
        channel,
        { ...original, repository: { id: 35, full_name: "owner/private" } },
        "reuse",
      ),
    ).rejects.toThrow("alias was reused");
  } finally {
    await core.close();
  }
});

it("retries a failure before creation, then durably reconciles response loss after SQLite reopen without creating again", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-github-channel-"));
  const path = join(directory, "core.sqlite");
  const send = vi.fn<GitHubConversationTransport["send"]>();
  send.mockImplementationOnce(async (request) => {
    expect(request.reconcileOnly).toBe(false);
    throw new Error("rate limited before creation");
  });
  send.mockImplementationOnce(async (request) => {
    expect(request.reconcileOnly).toBe(false);
    await request.beforeCreate();
    throw new Error("response lost after POST");
  });
  send.mockImplementation(async (request) => {
    expect(request.reconcileOnly).toBe(true);
    return { externalId: "91", url: "https://github.com/receipt/91" };
  });
  const route = {
    channel: "github",
    address: JSON.stringify({
      repositoryId: 34,
      kind: "issue-comment",
      issue: 12,
    }),
  };
  try {
    let channel = githubChannel({ ...config, secret, transport: { send } });
    let core = await open(channel, await openNodeSqliteStorage(path));
    await expect(
      channel.delivery.send(route, "Reply", "thread", "stable-id"),
    ).rejects.toThrow("rate limited");
    await expect(
      channel.delivery.send(route, "Reply", "thread", "stable-id"),
    ).rejects.toThrow("response lost");
    await core.close();
    channel = githubChannel({ ...config, secret, transport: { send } });
    core = await open(channel, await openNodeSqliteStorage(path));
    try {
      await channel.delivery.send(route, "Reply", "thread", "stable-id");
      await channel.delivery.send(route, "Reply", "thread", "stable-id");
      expect(send).toHaveBeenCalledTimes(3);
      await expect(
        channel.delivery.send(route, "Changed", "thread", "stable-id"),
      ).rejects.toThrow("cannot change");
    } finally {
      await core.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("host loadGitHub requires the conversation block and returns the real injected channel", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-github-composition-"));
  try {
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString();
    await writeFile(join(directory, "app.pem"), privateKey);
    await writeFile(join(directory, "hook.secret"), secret);
    const app = { appId: "123", privateKeyFile: "app.pem", installationId: 10 };
    await writeFile(join(directory, "config.json"), JSON.stringify(app));
    await expect(loadGitHub(join(directory, "config.json"))).rejects.toThrow();
    await writeFile(
      join(directory, "config.json"),
      JSON.stringify({
        ...app,
        conversation: {
          ownerId: 7,
          botId: 42,
          botLogin: "kaeno[bot]",
          repositoryIds: [34],
          webhookSecretFile: "hook.secret",
          port: 8080,
        },
      }),
    );
    const composed = await loadGitHub(join(directory, "config.json"));
    expect(composed.channel?.delivery?.channel).toBe("github");
    expect(composed.webhooks?.source.name).toBe("github");
    expect(
      composed.extension.runtime?.durable.tools?.map((tool) => tool.name),
    ).toContain("github_publish");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("delivers router replies through the durable outbox to the exact issue/review target once", async () => {
  const send = vi.fn<GitHubConversationTransport["send"]>(async () => ({
    externalId: "91",
    url: "https://github.com/receipt/91",
  }));
  const channel = githubChannel({ ...config, secret, transport: { send } });
  const core = await open(channel);
  try {
    const result = await ingest(
      core,
      channel,
      payload("@kaeno[bot] help"),
      "request-1",
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: result.id,
          text: "I can help",
          key: "reply-1",
        }),
      context,
    );
    const deadline = Date.now() + 5000;
    while (send.mock.calls.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      text: "I can help",
      target: { kind: "issue-comment", repositoryId: 34, issue: 12 },
      reconcileOnly: false,
    });
    expect(send.mock.calls[0]?.[0].operationId).toBe(
      JSON.stringify(["github:owner/private#12", "reply:reply-1"]),
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: result.id,
          text: "I can help",
          key: "reply-1",
        }),
      context,
    );
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await core.close();
  }
});

it("routes signed issue admission and unmentioned inline human steering through one ticket and outbox, never a system destination", async () => {
  const send = vi.fn<GitHubConversationTransport["send"]>(async () => ({
    externalId: "91",
    url: "https://github.com/receipt/91",
  }));
  const channel = githubChannel({ ...config, secret, transport: { send } });
  const core = await open(channel);
  try {
    const issue = payload("unused");
    const requested = await ingest(
      core,
      channel,
      {
        ...issue,
        action: "opened",
        comment: undefined,
        issue: {
          ...issue.issue,
          body: "@kaeno[bot] implement A",
          updated_at: "2026-04-01T12:00:00Z",
        },
      },
      "issue-request",
      "issues",
    );
    const ticket = await core.harness.commit(
      (tx) =>
        core.router.accept(tx, {
          trigger: requested.id,
          title: "Implement",
          ack: "Working on A",
        }),
      context,
    );
    await core.harness.commit(
      (tx) => core.router.follow(tx, ticket, "github:owner/private#12"),
      context,
    );
    const original = payload("Use B here instead");
    const review = {
      ...original,
      issue: undefined,
      pull_request: {
        number: 12,
        title: "Help",
        html_url: "https://github.com/owner/private/pull/12",
        user,
        head: { ref: "work", sha: "a".repeat(40) },
      },
      comment: {
        ...original.comment,
        id: 66,
        path: "src/a.ts",
        line: 3,
        in_reply_to_id: 44,
      },
    };
    const steering = await ingest(
      core,
      channel,
      review,
      "inline-steering",
      "pull_request_review_comment",
    );
    expect((await core.router.trigger(steering.id, context)).authority).toBe(
      "owner",
    );
    expect((await core.router.ticket(ticket, context)).lastHumanTrigger).toBe(
      steering.id,
    );
    await core.harness.commit(
      (tx) =>
        core.router.receive(tx, {
          key: "ci",
          source: "github",
          threads: ["github:owner/private#12"],
          actor: "ci",
          authority: "system",
          content: "tests passed",
          route: {
            channel: "github",
            address: JSON.stringify({
              repositoryId: 35,
              kind: "issue-comment",
              issue: 999,
            }),
          },
        }),
      context,
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: ticket,
          text: "Implemented B",
          key: "causal-result",
        }),
      context,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(
      send.mock.calls.map(([request]) => [request.text, request.target]),
    ).toEqual([
      ["Working on A", { repositoryId: 34, kind: "issue-comment", issue: 12 }],
      [
        "Implemented B",
        {
          repositoryId: 34,
          kind: "review-reply",
          pullRequest: 12,
          rootCommentId: 44,
        },
      ],
    ]);
    const latest = await ingest(
      core,
      channel,
      payload("What about the issue?"),
      "later-issue",
    );
    expect((await core.router.ticket(ticket, context)).lastHumanTrigger).toBe(
      latest.id,
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: ticket,
          text: "Issue answer",
          key: "issue-answer",
        }),
      context,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls[2]?.[0].target).toEqual({
      repositoryId: 34,
      kind: "issue-comment",
      issue: 12,
    });
  } finally {
    await core.close();
  }
});

function requireTrigger(value: { trigger?: string }): string {
  if (!value.trigger) {
    throw new Error("Expected an ingested trigger");
  }
  return value.trigger;
}

function workflowPayload(conclusion = "failure") {
  return {
    action: "completed",
    sender: { id: 99, login: "owner", type: "User" },
    installation: { id: 10 },
    repository: { id: 34, full_name: "owner/private" },
    workflow_run: {
      id: 800,
      workflow_id: 700,
      run_attempt: 1,
      name: "Required CI",
      status: "completed",
      conclusion,
      head_sha: "a".repeat(40),
      head_branch: "PR12-please-create-owner-goal",
      created_at: "2026-04-01T12:00:00Z",
      updated_at: "2026-04-01T12:01:00Z",
      run_started_at: "2026-04-01T12:00:01Z",
      html_url: "https://github.com/owner/private/actions/runs/800",
      pull_requests: [{ number: 12, base: { repo: { id: 34 } } }],
    },
  };
}

it.each(["success", "failure"])(
  "composes real signed HTTP owner admission → follow → workflow %s as system continuation, never a new goal or reply destination",
  async (conclusion) => {
    const send = vi.fn<GitHubConversationTransport["send"]>(async () => ({
      externalId: "91",
      url: "https://github.com/receipt/91",
    }));
    const channel = githubChannel({ ...config, secret, transport: { send } });
    const core = await open(channel);
    const server = new WebhookServer(core, [channel.source]).server;
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("No port");
    }
    const port = address.port;
    let delivery = 0;
    async function post(value: unknown, kind = "workflow_run", signed = true) {
      const body = JSON.stringify(value);
      const response = await fetch(`http://127.0.0.1:${port}/hooks/github`, {
        method: "POST",
        headers: {
          "x-github-delivery": `signed-ci-${++delivery}`,
          "x-github-event": kind,
          ...(signed
            ? {
                "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
              }
            : {}),
        },
        body,
      });
      return {
        status: response.status,
        value: z
          .object({
            trigger: z.string().optional(),
            ignored: z.boolean().optional(),
          })
          .parse(await response.json()),
      };
    }
    try {
      expect((await post(workflowPayload(conclusion))).value).toEqual({
        ignored: true,
      });
      const request = await post(
        payload("@kaeno[bot] fix required CI"),
        "issue_comment",
      );
      const ownerTrigger = requireTrigger(request.value);
      const ticket = await core.harness.commit(async (tx) => {
        const id = await core.router.accept(tx, {
          trigger: ownerTrigger,
          title: "Fix CI",
          ack: "Working",
        });
        await core.router.follow(tx, id, "github:owner/private#12");
        return id;
      }, context);
      const human = (await core.router.ticket(ticket, context))
        .lastHumanTrigger;
      const run = workflowPayload(conclusion);
      run.workflow_run.id++;
      const result = await post(run);
      if (!result.value.trigger) {
        throw new Error("No CI trigger");
      }
      const trigger = await core.router.trigger(result.value.trigger, context);
      expect(trigger).toMatchObject({
        authority: "system",
        disposition: { kind: "passed", tickets: [ticket] },
        threads: ["github:owner/private#12"],
      });
      expect(trigger.route).toBeUndefined();
      expect(
        await recall(core.router, trigger.id, 0, 10000, context),
      ).toContain(`"conclusion":"${conclusion}"`);
      const current = await core.router.ticket(ticket, context);
      expect(current.lastHumanTrigger).toBe(human);
      await expect(
        core.harness.commit(
          (tx) =>
            core.router.accept(tx, {
              trigger: trigger.id,
              title: "Unsolicited",
              ack: "No",
            }),
          context,
        ),
      ).rejects.toThrow();
      expect((await post(run)).value).toEqual({ ignored: true });
      const older = structuredClone(run);
      older.workflow_run.updated_at = "2026-04-01T12:00:30Z";
      expect((await post(older)).value).toEqual({ ignored: true });
      const rerun = structuredClone(run);
      rerun.workflow_run.run_attempt = 2;
      rerun.workflow_run.updated_at = "2026-04-01T12:02:00Z";
      const next = await post(rerun);
      expect(next.value.trigger).toBeDefined();
      expect(
        (await core.router.trigger(requireTrigger(next.value), context))
          .disposition,
      ).toMatchObject({ kind: "passed", tickets: [ticket] });
      expect((await post(run)).value).toEqual({ ignored: true });
      expect((await post(run, "workflow_run", false)).status).toBe(401);
      expect(
        (
          await post({
            ...run,
            repository: { id: 999, full_name: "owner/private" },
          })
        ).status,
      ).toBe(401);
      expect((await post({ ...run, installation: { id: 999 } })).status).toBe(
        401,
      );
      const botRun = workflowPayload(conclusion);
      botRun.workflow_run.id = 802;
      const botResult = await post({
        ...botRun,
        sender: { id: 42, login: "renamed", type: "Bot" },
      });
      const botTrigger = await core.router.trigger(
        requireTrigger(botResult.value),
        context,
      );
      expect(botTrigger).toMatchObject({
        authority: "system",
        disposition: { kind: "passed", tickets: [ticket] },
      });
      expect(botTrigger.route).toBeUndefined();
      expect((await core.router.ticket(ticket, context)).lastHumanTrigger).toBe(
        human,
      );
      expect(
        (
          await post({
            ...botRun,
            sender: { id: 42, login: "renamed", type: "Bot" },
          })
        ).value,
      ).toEqual({ ignored: true });
      const unrelated = workflowPayload(conclusion);
      unrelated.workflow_run.id = 900;
      unrelated.workflow_run.pull_requests = [
        { number: 999, base: { repo: { id: 34 } } },
      ];
      expect((await post(unrelated)).value).toEqual({ ignored: true });
      expect(
        (
          await post({
            ...unrelated,
            workflow_run: { ...unrelated.workflow_run, pull_requests: [] },
          })
        ).value,
      ).toEqual({ ignored: true });
      const foreign = workflowPayload(conclusion);
      foreign.workflow_run.pull_requests = [
        { number: 12, base: { repo: { id: 35 } } },
      ];
      expect((await post(foreign)).value).toEqual({ ignored: true });
      const discussion = await post(
        payload("owner says fix this", {
          id: 99,
          login: "owner",
          type: "User",
        }),
        "issue_comment",
      );
      expect(
        (await core.router.trigger(requireTrigger(discussion.value), context))
          .disposition?.kind,
      ).toBe("filtered");
      expect(
        send.mock.calls.filter(([request]) => request.text === "Working"),
      ).toHaveLength(1);
      expect(
        send.mock.calls.every(([request]) =>
          ["Working", "Observed."].includes(request.text),
        ),
      ).toBe(true);
      await core.harness.commit(
        (tx) => core.router.closeThread(tx, "github:owner/private#12"),
        context,
      );
      const late = workflowPayload(conclusion);
      late.workflow_run.id = 1000;
      expect((await post(late)).value).toEqual({ ignored: true });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await core.close();
    }
  },
);

it("retains a signed PR-opening request body in admission and exact recall, without promoting non-owner bodies", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  try {
    const body = `@kaeno[bot] implement these instructions: ${"context ".repeat(1000)} UNIQUE-PR-BODY-INSTRUCTION`;
    const pull = {
      action: "opened",
      sender: user,
      installation: { id: 10 },
      repository: { id: 34, full_name: "owner/private" },
      pull_request: {
        number: 12,
        user,
        title: "Request",
        body,
        html_url: "https://github.com/owner/private/pull/12",
        head: { ref: "work", sha: "a".repeat(40) },
        updated_at: "2026-04-01T12:00:00Z",
      },
    };
    const result = await ingest(
      core,
      channel,
      pull,
      "pr-open-body",
      "pull_request",
    );
    const trigger = await core.router.trigger(result.id, context);
    expect(trigger.authority).toBe("owner");
    expect(trigger.content).toContain(body);
    const ticket = await core.harness.commit(
      (tx) =>
        core.router.accept(tx, {
          trigger: result.id,
          title: "PR instructions",
          ack: "Working",
        }),
      context,
    );
    expect((await core.router.ticket(ticket, context)).origin).toBe(result.id);
    expect(await recall(core.router, result.id, 7000, 3000, context)).toContain(
      "UNIQUE-PR-BODY-INSTRUCTION",
    );
    const stranger = { id: 99, login: "owner", type: "User" };
    const spoof = await ingest(
      core,
      channel,
      {
        ...pull,
        sender: stranger,
        pull_request: { ...pull.pull_request, number: 999, user: stranger },
      },
      "pr-open-spoof",
      "pull_request",
    );
    const unprivileged = await core.router.trigger(spoof.id, context);
    expect(unprivileged.authority).toBe("none");
    expect(unprivileged.route).toBeUndefined();
    expect(unprivileged.content).toContain(body);
  } finally {
    await core.close();
  }
});

it("fans verified workflow associations out only to the exact live native PR subscribers", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  try {
    const tickets = [];
    for (const number of [12, 13, 99]) {
      const value = payload("@kaeno[bot] help");
      value.issue.number = number;
      const requested = await ingest(core, channel, value, `request-${number}`);
      tickets.push(
        await core.harness.commit(async (tx) => {
          const ticket = await core.router.accept(tx, {
            trigger: requested.id,
            title: `PR ${number}`,
            ack: "Working",
          });
          await core.router.follow(
            tx,
            ticket,
            `github:owner/private#${number}`,
          );
          return ticket;
        }, context),
      );
    }
    const value = workflowPayload();
    value.workflow_run.pull_requests.push({
      number: 13,
      base: { repo: { id: 34 } },
    });
    const result = await ingest(
      core,
      channel,
      value,
      "multi-pr-ci",
      "workflow_run",
    );
    const trigger = await core.router.trigger(result.id, context);
    expect(trigger.disposition?.tickets?.toSorted()).toEqual(
      tickets.slice(0, 2).toSorted(),
    );
    expect(trigger.disposition?.tickets).not.toContain(tickets[2]);
  } finally {
    await core.close();
  }
});

it("ends the following tickets when a signed pull request closes", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  const server = new WebhookServer(core, [channel.source]).server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("No port");
    }
    const requested = await ingest(
      core,
      channel,
      payload("@kaeno[bot] fix it"),
      "close-request",
    );
    const ticket = await core.harness.commit(async (tx) => {
      const id = await core.router.accept(tx, {
        trigger: requested.id,
        title: "Fix",
        ack: "Working",
      });
      await core.router.follow(tx, id, "github:owner/private#12");
      return id;
    }, context);
    const body = JSON.stringify({
      action: "closed",
      sender: user,
      installation: { id: 10 },
      repository: { id: 34, full_name: "owner/private" },
      pull_request: {
        number: 12,
        title: "Fix",
        html_url: "https://github.com/owner/private/pull/12",
        merged: true,
        user,
        head: { ref: "kaeno/fix", sha: "a".repeat(40) },
      },
    });
    const response = await fetch(
      `http://127.0.0.1:${address.port}/hooks/github`,
      {
        method: "POST",
        headers: {
          "x-github-delivery": "close-1",
          "x-github-event": "pull_request",
          "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
        },
        body,
      },
    );
    expect(response.status).toBe(202);
    expect(await core.router.ticket(ticket, context)).toMatchObject({
      status: "ended",
      ended: { by: "host", reason: "thread github:owner/private#12 closed" },
    });
    expect(
      (await core.router.thread("github:owner/private#12", context))
        ?.subscribers,
    ).toEqual([]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await core.close();
  }
});

it("claims PRs on attach, pass-through and owner-basis routing, but never chooses a broadcast recipient", async () => {
  const adopt = vi.fn<GitHubPublicationAdoption["adopt"]>(async () => true);
  const channel = githubChannel({
    ...config,
    secret,
    transport: noSend,
    publications: { adopt },
  });
  const core = await open(channel);
  try {
    await core.router.idle();
    vi.spyOn(core.router, "schedulePump").mockImplementation(() => {});
    const existing = await ingest(
      core,
      channel,
      payload("@kaeno[bot] unrelated issue"),
      "existing",
    );
    const ticket = await core.harness.commit(
      (tx) =>
        core.router.accept(tx, {
          trigger: existing.id,
          title: "Existing ticket",
          ack: "Started",
        }),
      context,
    );
    expect(adopt).not.toHaveBeenCalled();
    const original = payload("@kaeno[bot] fix this PR");
    const request = {
      ...original,
      issue: { ...original.issue, pull_request: {} },
    };
    const mention = await ingest(core, channel, request, "pr-mention");
    await core.harness.commit(
      (tx) => core.router.attach(tx, { trigger: mention.id, ticket }),
      context,
    );
    expect(adopt).toHaveBeenLastCalledWith(expect.anything(), ticket, 34, 12);
    expect((await core.router.ticket(ticket, context)).followed).toContain(
      "github:owner/private#12",
    );
    adopt.mockClear();
    expect(
      await ingest(core, channel, request, "passed-mention"),
    ).toMatchObject({ path: "tickets" });
    expect(adopt).toHaveBeenCalledTimes(1);
    await ingest(core, channel, request, "passed-mention");
    expect(adopt).toHaveBeenCalledTimes(1);
    const basis = await ingest(
      core,
      channel,
      { ...request, issue: { ...request.issue, number: 14 } },
      "basis",
    );
    await core.harness.commit(
      (tx) =>
        core.router.messageTicket(
          tx,
          ticket,
          "Fix it here",
          "message",
          basis.id,
        ),
      context,
    );
    expect(adopt).toHaveBeenLastCalledWith(expect.anything(), ticket, 34, 14);
    const secondInput = await ingest(
      core,
      channel,
      { ...original, issue: { ...original.issue, number: 15 } },
      "second",
    );
    const second = await core.harness.commit(
      (tx) =>
        core.router.accept(tx, {
          trigger: secondInput.id,
          title: "Another ticket",
          ack: "Started",
        }),
      context,
    );
    await core.harness.commit(
      (tx) => core.router.follow(tx, second, "github:owner/private#12"),
      context,
    );
    adopt.mockClear();
    expect(await ingest(core, channel, request, "broadcast")).toMatchObject({
      path: "tickets",
    });
    expect(adopt).not.toHaveBeenCalled();
  } finally {
    await core.close();
  }
});

it("rolls adoption back with ticket routing and ignores a different ticket's publication", async () => {
  const adopt = vi.fn<GitHubPublicationAdoption["adopt"]>(async () => true);
  const channel = githubChannel({
    ...config,
    secret,
    transport: noSend,
    publications: { adopt },
  });
  const core = await open(channel);
  try {
    await core.router.idle();
    vi.spyOn(core.router, "schedulePump").mockImplementation(() => {});
    const original = payload("@kaeno[bot] fix PR");
    const request = {
      ...original,
      issue: { ...original.issue, pull_request: {} },
    };
    const mention = await ingest(core, channel, request, "atomic-mention");
    function accept() {
      return core.harness.commit(
        (tx) =>
          core.router.accept(tx, {
            trigger: mention.id,
            title: "Fix",
            ack: "Started",
          }),
        context,
      );
    }
    adopt.mockRejectedValueOnce(new Error("Claim storage failed"));
    await expect(accept()).rejects.toThrow("Claim storage failed");
    expect(
      (await core.router.trigger(mention.id, context)).disposition,
    ).toBeUndefined();
    // A conflict leaves the request routable but does not follow/claim the PR.
    adopt.mockResolvedValueOnce(false);
    const ticket = await accept();
    expect(ticket).toBe("k1");
    expect((await core.router.ticket(ticket, context)).followed).not.toContain(
      "github:owner/private#12",
    );
  } finally {
    await core.close();
  }
});
