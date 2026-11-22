import { expect, it, vi } from "vitest";
import { GitHubClient, githubConversationTransport } from "./index.ts";

const endpoints = {
  get: (name: string) =>
    name === "github"
      ? {
          upstream: "https://api.github.com/",
          headers: { authorization: "Bearer host-token" },
        }
      : undefined,
};
const repository = {
  id: 34,
  full_name: "owner/private",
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
    client: new GitHubClient({ endpoints, fetch }),
    fetch,
  };
}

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
      return Response.json({ number: 12, state: "open" });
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
      return Response.json({ number: 12, state: "open" });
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
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer host-token",
    );
    if (url.pathname === "/repositories/34") {
      return revoked
        ? new Response("denied", { status: 403 })
        : Response.json({ ...repository, full_name: name });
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
    client: new GitHubClient({ endpoints, fetch }),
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
});

it("refuses to call GitHub until the owner configures the github endpoint", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const client = new GitHubClient({
    endpoints: { get: () => undefined },
    fetch,
  });
  await expect(client.repository(34)).rejects.toThrow(
    "has not configured the github egress endpoint",
  );
  expect(fetch).not.toHaveBeenCalled();
});
