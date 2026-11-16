import { generateKeyPairSync } from "node:crypto";
import { expect, it, vi } from "vitest";
import { GitHubClient, githubConversationTransport } from "./index.ts";

const privateKey = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ format: "pem", type: "pkcs8" })
  .toString();
const repository = {
  id: 34,
  full_name: "owner/private",
  default_branch: "main",
};
const pull = {
  number: 12,
  html_url: "https://github.com/owner/private/pull/12",
  state: "open",
  draft: false,
  node_id: "PR_node",
  head: { ref: "kaeno/work", repo: { id: 34 } },
  base: { ref: "main" },
};
function setup(handler: (url: URL, init?: RequestInit) => Response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer host-token",
    );
    expect(init?.redirect).toBe("error");
    return handler(new URL(String(input)), init);
  });
  return {
    client: new GitHubClient({ appId: "123", privateKey, fetch }),
    fetch,
  };
}

it("creates ready-for-review PRs, never drafts", async () => {
  const { client, fetch } = setup((_url, init) => {
    if (init?.method === "POST") {
      return Response.json(pull);
    }
    return Response.json([]);
  });
  expect(
    await client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).toMatchObject({ draft: false, number: 12 });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    head: "kaeno/work",
    base: "main",
    title: "Changes",
    body: "Tested",
    draft: false,
  });
});

it("reuses a ready PR without creating another or changing its review state", async () => {
  const { client, fetch } = setup(() => Response.json([pull]));
  expect(
    await client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).toMatchObject({ draft: false });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("converts an existing draft to ready and converges after a lost mutation response", async () => {
  let draft = true;
  let loseResponse = true;
  const { client, fetch } = setup((url) => {
    if (url.pathname === "/graphql") {
      draft = false;
      if (loseResponse) {
        loseResponse = false;
        throw new Error("lost response");
      }
      return Response.json({
        data: {
          markPullRequestReadyForReview: { pullRequest: { isDraft: false } },
        },
      });
    }
    return Response.json([{ ...pull, draft }]);
  });
  await expect(
    client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).rejects.toThrow("request failed");
  expect(
    await client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).toMatchObject({ draft: false });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).variables).toEqual({
    id: "PR_node",
  });
});

it("marks an existing draft ready without creating another PR", async () => {
  const { client, fetch } = setup((url) =>
    url.pathname === "/graphql"
      ? Response.json({
          data: {
            markPullRequestReadyForReview: { pullRequest: { isDraft: false } },
          },
        })
      : Response.json([{ ...pull, draft: true }]),
  );
  expect(
    await client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).toMatchObject({ draft: false, number: 12 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("checks conversion succeeded rather than claiming a failed mutation made the PR ready", async () => {
  const { client } = setup((url) =>
    url.pathname === "/graphql"
      ? Response.json({
          data: {
            markPullRequestReadyForReview: { pullRequest: { isDraft: true } },
          },
        })
      : Response.json([{ ...pull, draft: true }]),
  );
  await expect(
    client.workPull(
      "host-token",
      repository,
      "kaeno/work",
      "main",
      "Changes",
      "Tested",
    ),
  ).rejects.toThrow();
});

it.each([{ state: "closed" }, { base: { ref: "other" } }])(
  "still rejects unsafe existing work PRs: %j",
  async (change) => {
    const { client, fetch } = setup(() =>
      Response.json([{ ...pull, ...change }]),
    );
    await expect(
      client.workPull(
        "host-token",
        repository,
        "kaeno/work",
        "main",
        "Changes",
        "Tested",
      ),
    ).rejects.toThrow("existing work PR");
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it("finds a prior comment on later pages without posting again", async () => {
  const marker = "<!-- kaeno-comment:invocation -->";
  const comment = {
    id: 1,
    html_url: "https://github.com/owner/private/pull/12#issuecomment-1",
    body: "Other comment",
  };
  const { client, fetch } = setup((url, init) => {
    expect(init?.method).toBe("GET");
    if (url.pathname.endsWith("/pulls/12")) {
      return Response.json({
        ...pull,
        title: "Changes",
        merged: false,
        head: { ref: "work", sha: "a".repeat(40), repo: repository },
        base: { ref: "main", sha: "b".repeat(40), repo: repository },
      });
    }
    if (url.searchParams.get("page") === "1") {
      return Response.json(
        Array.from({ length: 100 }, (_, index) => ({
          ...comment,
          id: index + 1,
        })),
      );
    }
    return Response.json([
      { ...comment, id: 101, body: `Already posted\n\n${marker}` },
    ]);
  });
  expect(
    await client.comment("host-token", repository, 12, "Retry", marker),
  ).toMatchObject({ id: 101 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("does not post an issue comment when the target is not an accessible pull request", async () => {
  const { client, fetch } = setup(
    () => new Response("private error", { status: 404 }),
  );
  await expect(
    client.comment("host-token", repository, 12, "Reply", "marker"),
  ).rejects.toThrow("HTTP 404");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("conversation reconciliation ignores outsider marker copies and never recreates an uncertain send", async () => {
  const marker = "<!-- test-operation -->";
  const beforeCreate = vi.fn<() => Promise<void>>(async () => {});
  const { client, fetch } = setup((url) => {
    if (url.pathname.endsWith("/comments")) {
      return Response.json([
        {
          id: 91,
          html_url: "https://github.com/a/b/issues/12#91",
          body: `hello\n\n${marker}`,
          user: { id: 999 },
        },
      ]);
    }
    return Response.json({ number: 12 });
  });
  await expect(
    client.conversationComment(
      "host-token",
      repository,
      { repositoryId: 34, kind: "issue-comment", issue: 12 },
      "hello",
      marker,
      42,
      true,
      beforeCreate,
    ),
  ).rejects.toThrow("uncertain");
  expect(beforeCreate).not.toHaveBeenCalled();
  expect(fetch.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
});

it("reconciles a bot-authored inline reply only in the verified root discussion", async () => {
  const marker = "<!-- test-operation -->";
  const { client, fetch } = setup((url) => {
    if (url.pathname.endsWith("/pulls/12")) {
      return Response.json(pull);
    }
    if (url.pathname.endsWith("/comments/5")) {
      return Response.json({
        id: 5,
        pull_request_url: "https://api.github.com/repos/owner/private/pulls/12",
      });
    }
    return Response.json([
      {
        id: 90,
        html_url: "https://github.com/a/b/pull/12#90",
        body: `hello\n\n${marker}`,
        user: { id: 42 },
        in_reply_to_id: 6,
      },
      {
        id: 91,
        html_url: "https://github.com/a/b/pull/12#91",
        body: `hello\n\n${marker}`,
        user: { id: 42 },
        in_reply_to_id: 5,
      },
    ]);
  });
  expect(
    await client.conversationComment(
      "host-token",
      repository,
      {
        repositoryId: 34,
        kind: "review-reply",
        pullRequest: 12,
        rootCommentId: 5,
      },
      "hello",
      marker,
      42,
      true,
      async () => {},
    ),
  ).toMatchObject({ id: 91 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("posts new inline replies through the root reply endpoint and refuses nested roots", async () => {
  let nested = false;
  const beforeCreate = vi.fn<() => Promise<void>>(async () => {});
  const { client, fetch } = setup((url, init) => {
    if (url.pathname.endsWith("/pulls/12")) {
      return Response.json(pull);
    }
    if (url.pathname.endsWith("/comments/5")) {
      return Response.json({
        id: 5,
        ...(nested ? { in_reply_to_id: 4 } : {}),
        pull_request_url: "https://api.github.com/repos/owner/private/pulls/12",
      });
    }
    if (init?.method === "POST") {
      return Response.json({
        id: 91,
        html_url: "https://github.com/a/b/pull/12#91",
        user: { id: 42 },
      });
    }
    return Response.json([]);
  });
  const target = {
    repositoryId: 34,
    kind: "review-reply",
    pullRequest: 12,
    rootCommentId: 5,
  } as const;
  await client.conversationComment(
    "host-token",
    repository,
    target,
    "hello",
    "marker",
    42,
    false,
    beforeCreate,
  );
  expect(beforeCreate).toHaveBeenCalledOnce();
  expect(String(fetch.mock.calls.at(-1)?.[0])).toBe(
    "https://api.github.com/repos/owner/private/pulls/12/comments/5/replies",
  );
  nested = true;
  await expect(
    client.conversationComment(
      "host-token",
      repository,
      target,
      "hello",
      "marker",
      42,
      false,
      beforeCreate,
    ),
  ).rejects.toThrow("verified root");
  expect(beforeCreate).toHaveBeenCalledOnce();
});

it("revalidates numeric repository access after rename and revocation, and reconciles response loss without a second POST", async () => {
  let name = "owner/renamed";
  let revoked = false;
  const comments: {
    id: number;
    html_url: string;
    body: string;
    user: { id: number };
  }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/app/installations/10/access_tokens") {
      return revoked
        ? new Response("denied", { status: 403 })
        : Response.json({ token: "host-token" });
    }
    if (url.pathname === "/repositories/34") {
      return Response.json({ ...repository, full_name: name });
    }
    expect(url.pathname.startsWith(`/repos/${name}/`)).toBe(true);
    if (url.pathname.endsWith("/comments")) {
      if (init?.method === "POST") {
        comments.push({
          id: 91,
          html_url: "https://github.com/receipt/91",
          body: JSON.parse(String(init.body)).body,
          user: { id: 42 },
        });
        throw new Error("response lost after creation");
      }
      return Response.json(comments);
    }
    return Response.json({ number: 12 });
  });
  const transport = githubConversationTransport({
    client: new GitHubClient({ appId: "123", privateKey, fetch }),
    installationId: 10,
    repositoryIds: [34],
    botId: 42,
  });
  const beforeCreate = vi.fn<() => Promise<void>>(async () => {});
  const request = {
    operationId: "stable-operation",
    target: {
      repositoryId: 34,
      kind: "issue-comment" as const,
      issue: 12,
    },
    text: "Result",
    reconcileOnly: false,
    beforeCreate,
  };
  await expect(transport.send(request)).rejects.toThrow("request failed");
  expect(beforeCreate).toHaveBeenCalledOnce();
  expect(
    await transport.send({ ...request, reconcileOnly: true }),
  ).toMatchObject({ externalId: "91" });
  expect(comments).toHaveLength(1);
  name = "owner/renamed-again";
  await transport.send({ ...request, reconcileOnly: true });
  revoked = true;
  const before = fetch.mock.calls.length;
  await expect(
    transport.send({ ...request, operationId: "new-op" }),
  ).rejects.toThrow("HTTP 403");
  expect(fetch.mock.calls).toHaveLength(before + 1);
  expect(comments).toHaveLength(1);
  expect(beforeCreate).toHaveBeenCalledOnce();
  expect(
    fetch.mock.calls
      .filter(([url]) => String(url).endsWith("/access_tokens"))
      .map(([, init]) => JSON.parse(String(init?.body))),
  ).toEqual(Array.from({ length: 4 }, () => ({ repository_ids: [34] })));
});
