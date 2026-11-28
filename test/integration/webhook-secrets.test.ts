import { DatabaseSync } from "node:sqlite";
import type { Server } from "node:http";
import { createModels } from "@earendil-works/pi-ai/models";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { ApiServer } from "../../src/channels/api/index.ts";
import { githubConversationAdapter } from "../../src/channels/github/index.ts";
import { openKaeno } from "../../src/core/application/index.ts";
import { WebhookSecretStore } from "../../src/host/webhooks/index.ts";

const SECRET = "github-webhook-secret-0123456789abcdef";
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise((resolve) => server.close(resolve));
  }
});

it("lets the owner manage webhook secrets through the API without reading them back", async () => {
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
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
      instructions: "Assist",
    },
    extensions: [],
  });
  const store = new WebhookSecretStore(new DatabaseSync(":memory:"));
  try {
    const server = new ApiServer(core, "test-token", { webhooks: store })
      .server;
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected TCP listener");
    }
    const base = `http://127.0.0.1:${address.port}/v1/webhooks`;
    const headers = { authorization: "Bearer test-token" };

    expect(
      (
        await fetch(`${base}/github`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ secret: "short" }),
        })
      ).status,
    ).toBe(400);
    expect(
      await (
        await fetch(`${base}/github`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ secret: SECRET }),
        })
      ).json(),
    ).toEqual({ source: "github" });
    const listing = await (await fetch(base, { headers })).text();
    expect(listing).not.toContain(SECRET);
    expect(JSON.parse(listing)).toEqual(["github"]);
    expect(store.get("github")).toBe(SECRET);
    expect((await fetch(base)).status).toBe(401);
    expect(
      await (
        await fetch(`${base}/github`, { method: "DELETE", headers })
      ).json(),
    ).toEqual({ source: "github", removed: true });
    expect(store.get("github")).toBeUndefined();
  } finally {
    await core.close();
  }
});

it("rejects GitHub deliveries until the owner configures the webhook secret", () => {
  const store = new WebhookSecretStore(new DatabaseSync(":memory:"));
  const adapter = githubConversationAdapter(() => store.get("github"), {
    ownerId: 7,
    botId: 42,
    botLogin: "bot-kaeno",
  });
  expect(() =>
    adapter.read(
      { "x-github-event": "ping", "x-github-delivery": "1" },
      Buffer.from("{}"),
    ),
  ).toThrow("not configured");
  store.put("github", { secret: SECRET });
  expect(() =>
    adapter.read(
      { "x-github-event": "ping", "x-github-delivery": "1" },
      Buffer.from("{}"),
    ),
  ).toThrow("signature");
});
