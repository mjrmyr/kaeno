import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  fauxAssistantMessage as answer,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createHmac, generateKeyPairSync } from "node:crypto";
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
} from "../../src/channels/github/index.ts";
import {
  parseTaskId,
  parseConversationId,
} from "../../src/core/durable/index.ts";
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
  proactive = false,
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
    models,
    assistant: setup,
    channels: [channel],
    ...(proactive
      ? { proactive: { tools: [] }, sources: { github: "candidate" as const } }
      : {}),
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
    const draft = await channel.source.prepare(tx, event, {
      key: delivery,
      source: "github",
      threads: event.threads.map((thread) => `github:${thread}`),
      actor: event.actor,
      authority: "none",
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
    // A validated destination is evidence, not owner authority; approved rules
    // can use it without manufacturing a channel route from event prose.
    expect(
      (await core.router.trigger(observed.id, context)).candidateRoute?.channel,
    ).toBe("github");
    const body = `@kaeno[bot] ${"x".repeat(6000)} EXACT-TAIL`;
    const admitted = await ingest(core, channel, payload(body), "request");
    const trigger = await core.router.trigger(admitted.id, context);
    expect(trigger.authority).toBe("owner");
    expect(trigger.route).toEqual({
      channel: "github",
      address: JSON.stringify({
        version: 1,
        repositoryId: 34,
        kind: "issue-comment",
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

it("durably reconciles response loss after SQLite reopen without changing intent or creating again", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-github-channel-"));
  const path = join(directory, "core.sqlite");
  const send = vi.fn<GitHubConversationTransport["send"]>();
  send.mockImplementationOnce(async (request) => {
    expect(request.reconcileOnly).toBe(false);
    throw new Error("response lost after POST");
  });
  send.mockImplementation(async (request) => {
    expect(request.reconcileOnly).toBe(true);
    return { externalId: "91", url: "https://github.com/receipt/91" };
  });
  const route = {
    channel: "github",
    address: JSON.stringify({
      version: 1,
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
    ).rejects.toThrow("response lost");
    await core.close();
    channel = githubChannel({ ...config, secret, transport: { send } });
    core = await open(channel, await openNodeSqliteStorage(path));
    try {
      await channel.delivery.send(route, "Reply", "thread", "stable-id");
      await channel.delivery.send(route, "Reply", "thread", "stable-id");
      expect(send).toHaveBeenCalledTimes(2);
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

it("host loadGitHub returns the real injected channel and removes direct worker comment registration in conversation mode", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-github-composition-"));
  try {
    const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
      .privateKey.export({ format: "pem", type: "pkcs8" })
      .toString();
    await writeFile(join(directory, "app.pem"), privateKey);
    await writeFile(join(directory, "hook.secret"), secret);
    await writeFile(
      join(directory, "config.json"),
      JSON.stringify({
        appId: "123",
        privateKeyFile: "app.pem",
        installationId: 10,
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
    ).not.toContain("github_comment");
    expect(
      composed.extension.runtime?.durable.tools?.map((tool) => tool.name),
    ).toContain("github_publish");
    expect(composed.extension.runtime?.proactiveTools).toContain(
      "github_get_pull_request",
    );
    expect(composed.extension.runtime?.proactiveTools).toContain(
      "github_publish",
    );
    expect(composed.extension.runtime?.proactiveTools).not.toContain(
      "github_list_repositories",
    );
    expect(composed.extension.runtime?.proactiveTools).not.toContain(
      "github_comment",
    );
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
              version: 1,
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
      [
        "Working on A",
        { version: 1, repositoryId: 34, kind: "issue-comment", issue: 12 },
      ],
      [
        "Implemented B",
        {
          version: 1,
          repositoryId: 34,
          kind: "review-reply",
          pullRequest: 12,
          rootCommentId: 44,
        },
      ],
    ]);
    // A later human input on the same shared thread changes its route cache.
    // An explicit answer report still resolves the earlier immutable Trigger route.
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
        core.router.report(tx, {
          ticket,
          workId: parseTaskId(1),
          key: "answer-old-inline",
          state: "answer",
          answerTo: steering.id,
          text: "Inline detail",
        }),
      context,
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: ticket,
          text: "Inline detail",
          key: "inline-answer",
        }),
      context,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls[2]?.[0].target).toMatchObject({
      kind: "review-reply",
      rootCommentId: 44,
    });
    expect((await core.router.ticket(ticket, context)).id).toBe(ticket);
  } finally {
    await core.close();
  }
});

it("retains signed canonical EventFacts and deliberately ignores comment edits/deletions in v1", async () => {
  const channel = githubChannel({ ...config, secret, transport: noSend });
  const core = await open(channel);
  try {
    const result = await ingest(core, channel, payload("observation"), "facts");
    expect((await core.router.trigger(result.id, context)).facts).toEqual({
      kind: "issue_comment.created",
      resources: [{ namespace: "github.repository", id: "34" }],
      occurredAt: Date.parse("2026-04-01T12:00:00Z"),
      identity: expect.any(String),
    });
    const repeated = await ingest(
      core,
      channel,
      payload("observation"),
      "another-delivery",
    );
    expect(
      (await core.router.trigger(repeated.id, context)).facts?.identity,
    ).toBe((await core.router.trigger(result.id, context)).facts?.identity);
    const other = payload("observation");
    other.comment.id = 56;
    const distinct = await ingest(core, channel, other, "distinct-comment");
    expect(
      (await core.router.trigger(distinct.id, context)).facts?.identity,
    ).not.toBe((await core.router.trigger(result.id, context)).facts?.identity);
    for (const action of ["edited", "deleted"]) {
      expect(
        decode(
          channel.source.adapter,
          { ...payload("@kaeno[bot] replace"), action },
          "issue_comment",
          action,
        ),
      ).toBeNull();
    }
  } finally {
    await core.close();
  }
});

it("admits a signed non-owner observation only under an approved numeric rule and pins its original destination", async () => {
  const send = vi.fn<GitHubConversationTransport["send"]>(async () => ({
    externalId: "91",
    url: "https://github.com/receipt/91",
  }));
  const channel = githubChannel({ ...config, secret, transport: { send } });
  const core = await open(channel, new MemoryStorage(), true);
  try {
    await core.harness.commit(async (tx) => {
      await core.router.proposePolicy(tx, {
        id: "github-rule-change",
        rule: "github-observation",
        expectedRevision: 0,
        input: {
          scope: {
            sources: ["github"],
            kinds: ["issue_comment.created"],
            resources: [{ namespace: "github.repository", id: "34" }],
            allowNone: true,
          },
          instructions: "Inspect this issue only",
          agent: "kaeno:worker",
          effects: { publishProposal: false, notify: "result" },
          budget: {
            maxConcurrent: 1,
            maxRunsPerHour: 1,
            maxRuntimeMs: 10000,
            maxEventAgeMs: 10000,
          },
        },
      });
      await core.router.approvePolicy(tx, "github-rule-change");
      await core.router.setPolicyMode(tx, {
        rule: "github-observation",
        expectedRevision: 1,
        mode: "auto",
      });
    }, context);
    const value = payload("Please inspect", { ...user, id: 99 });
    value.comment.updated_at = new Date().toISOString();
    const received = await ingest(core, channel, value, "rule-observation");
    const decision = await core.harness.commit(
      (tx) =>
        core.router.assessCandidate(tx, {
          trigger: received.id,
          rule: "github-observation",
          revision: 1,
          kind: "accept",
          reason: "Approved scope",
        }),
      context,
    );
    expect(decision.kind).toBe("accept");
    expect((await core.router.trigger(received.id, context)).authority).toBe(
      "none",
    );
    if (!decision.ticket) {
      throw new Error("Expected admitted ticket");
    }
    const ticket = await core.router.ticket(decision.ticket, context);
    expect(
      await core.router.effectiveAuthorization(
        parseConversationId(ticket.conversation),
        context,
      ),
    ).toMatchObject({
      active: true,
      resources: [{ namespace: "github.repository", id: "34" }],
      effects: { publishProposal: false },
    });
    await core.harness.commit(
      (tx) =>
        core.router.receive(tx, {
          key: "later-system-route",
          source: "github",
          threads: ["github:owner/private#12"],
          actor: "ci",
          authority: "system",
          content: "Observation",
          route: {
            channel: "github",
            address: JSON.stringify({
              version: 1,
              repositoryId: 34,
              kind: "review-reply",
              pullRequest: 12,
              rootCommentId: 99,
            }),
          },
        }),
      context,
    );
    await vi.waitFor(async () =>
      expect(
        (await core.router.ticket(ticket.id, context)).reports.some(
          (report) => report.state === "ready",
        ),
      ).toBe(true),
    );
    await core.harness.commit(
      (tx) =>
        core.router.reply(tx, {
          to: ticket.id,
          text: "Scoped result",
          key: "rule-result",
        }),
      context,
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0].target).toMatchObject({
      kind: "issue-comment",
      repositoryId: 34,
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
    // A user may initiate CI. Neither their ID nor the display actor grants authority.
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
      // Even a valid signed completion cannot solicit work before an owner request.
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
        facts: {
          kind: "workflow_run.completed",
          occurredAt: Date.parse(run.workflow_run.updated_at),
          resources: [{ namespace: "github.repository", id: "34" }],
        },
      });
      expect(trigger.route).toBeUndefined();
      expect(trigger.candidateRoute).toBeUndefined();
      expect(trigger.facts?.identity).toContain("801");
      expect(
        await recall(core.router, trigger.id, 0, 10000, context),
      ).toContain(`"conclusion":"${conclusion}"`);
      const current = await core.router.ticket(ticket, context);
      expect(current.lastHumanTrigger).toBe(human);
      expect(current.mandate).toBeUndefined();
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
      // Different delivery IDs, same signed revision, or older attempt/time cannot wake twice.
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
      expect(botTrigger.candidateRoute).toBeUndefined();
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
      // Branch/prose hints never substitute for a signed exact PR association.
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
      // The faux router may answer the initial human request before manual
      // accept. No completion produces a new acknowledgement or CI destination.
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
    // Full durable source survives bounded worker briefing. Exact recall can
    // retrieve the instructions beyond the inline prompt excerpt.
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

it.each(["owner-stop", "linked-pr-close"] as const)(
  "fences a queued GitHub admission acknowledgment after %s",
  async (ending) => {
    const send = vi.fn<GitHubConversationTransport["send"]>(async () => ({
      externalId: "91",
      url: "https://github.com/receipt/91",
    }));
    const channel = githubChannel({ ...config, secret, transport: { send } });
    const core = await open(channel);
    const thread = "github:owner/private#12";
    try {
      const request = await ingest(
        core,
        channel,
        payload("@kaeno[bot] help"),
        "queued-request",
      );
      const ticket = await core.harness.commit(async (tx) => {
        const ticket = await core.router.accept(tx, {
          trigger: request.id,
          title: "Help",
          ack: "Starting",
        });
        // End in the admitting transaction, before the outbox task can run.
        if (ending === "owner-stop") {
          await core.router.stopTicket(tx, ticket, "owner", "stop");
        } else {
          await core.router.follow(tx, ticket, thread);
          await core.router.closeThread(tx, thread);
        }
        return ticket;
      }, context);
      await vi.waitFor(async () => {
        expect(
          (await core.router.readReplies(thread, 0, context)).replies,
        ).toContainEqual(
          expect.objectContaining({
            requestId: `ack:${ticket}`,
            delivery: "failed",
          }),
        );
      });
      expect(send).not.toHaveBeenCalled();
      expect((await core.router.ticket(ticket, context)).status).toBe("ended");
    } finally {
      await core.close();
    }
  },
);

it.each(["owner-stop", "linked-pr-close"] as const)(
  "fences a delayed GitHub retry after %s without losing delivered receipts",
  async (ending) => {
    const send = vi.fn<GitHubConversationTransport["send"]>(async (request) => {
      if (request.text === "Later result") {
        throw new Error("response lost after POST");
      }
      return { externalId: "91", url: "https://github.com/receipt/91" };
    });
    const channel = githubChannel({ ...config, secret, transport: { send } });
    const core = await open(channel);
    const thread = "github:owner/private#12";
    try {
      const request = await ingest(
        core,
        channel,
        payload("@kaeno[bot] help"),
        "retry-request",
      );
      const ticket = await core.harness.commit(
        (tx) =>
          core.router.accept(tx, {
            trigger: request.id,
            title: "Help",
            ack: "Starting",
          }),
        context,
      );
      await vi.waitFor(async () => {
        expect(
          (await core.router.readReplies(thread, 0, context)).replies,
        ).toContainEqual(
          expect.objectContaining({
            requestId: `ack:${ticket}`,
            text: "Starting",
          }),
        );
      });
      const delivered = (await core.router.readReplies(thread, 0, context))
        .replies;
      expect(delivered[0]?.delivery).toBeUndefined();
      await core.harness.commit(
        (tx) =>
          core.router.reply(tx, {
            to: ticket,
            text: "Later result",
            key: "delayed-result",
          }),
        context,
      );
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(send.mock.calls[1]?.[0].reconcileOnly).toBe(false);
      await core.harness.commit(async (tx) => {
        if (ending === "owner-stop") {
          await core.router.stopTicket(tx, ticket, "owner", "stop");
        } else {
          await core.router.follow(tx, ticket, thread);
          await core.router.closeThread(tx, thread);
        }
      }, context);
      await vi.waitFor(
        async () => {
          const replies = (await core.router.readReplies(thread, 0, context))
            .replies;
          expect(replies).toContainEqual(
            expect.objectContaining({
              requestId: "reply:delayed-result",
              delivery: "failed",
            }),
          );
          expect(replies[0]).toEqual(delivered[0]);
        },
        { timeout: 6000 },
      );
      expect(send).toHaveBeenCalledTimes(2);
      // A replay cannot resurrect the canceled send or duplicate the failed receipt.
      await core.harness.commit(
        (tx) =>
          core.router.reply(tx, {
            to: ticket,
            text: "Later result",
            key: "delayed-result",
          }),
        context,
      );
      expect(
        (await core.router.readReplies(thread, 0, context)).replies,
      ).toHaveLength(2);
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      await core.close();
    }
  },
);
