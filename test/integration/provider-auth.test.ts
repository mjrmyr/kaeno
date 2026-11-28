import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { MemoryStorage } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { ApiServer, type ProviderLogin } from "../../src/channels/api/index.ts";
import { openKaeno } from "../../src/core/application/index.ts";
import { openProviders } from "../../src/host/providers/index.ts";

it.each([undefined, "operator-token"])(
  "connects and persists a provider through the API (token: %s)",
  async (token) => {
    await using resources = new AsyncDisposableStack();
    const directory = await mkdtemp(join(tmpdir(), "kaeno-provider-auth-"));
    resources.defer(() => rm(directory, { recursive: true, force: true }));
    const env = { KAENO_AUTH_FILE: join(directory, "auth.json") };
    const { models, management } = await openProviders(env);
    resources.defer(() => management.close());
    const openai = models.getProvider("openai");
    assert(openai);
    const model = { provider: "openai", modelId: "gpt-6.1-sol" };
    const access = "fake-provider-access-token";
    const refresh = "fake-provider-refresh-token";
    models.setProvider({
      ...openai,
      auth: {
        ...openai.auth,
        oauth: {
          name: "Fake subscription",
          async login(interaction) {
            interaction.notify({
              type: "auth_url",
              url: "https://provider.example/authorize",
            });
            await interaction.prompt({
              type: "select",
              message: "Select account",
              options: [{ id: "personal", label: "Personal" }],
            });
            const code = await interaction.prompt({
              type: "manual_code",
              message: "Paste code",
            });
            if (code !== "fake-auth-code") {
              throw new Error(`Rejected ${code}`);
            }
            return {
              type: "oauth",
              access,
              refresh,
              expires: Date.now() + 3_600_000,
              clientId: "fake-issued-client-id",
            };
          },
          async refresh(credential) {
            return credential;
          },
          async toAuth(credential) {
            return { apiKey: credential.access };
          },
        },
      },
    });
    const database = new DatabaseSync(":memory:");
    resources.defer(() => database.close());
    const core = await openKaeno({
      database,
      storage: new MemoryStorage(),
      models,
      assistant: { model, instructions: "Assistant" },
      work: { setup: { model, instructions: "Worker", tools: [] }, tools: [] },
      extensions: [],
    });
    resources.defer(() => core.close());
    const server = new ApiServer(core, token, { providers: management }).server;
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    resources.defer(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected TCP listener");
    }
    const origin = `http://127.0.0.1:${address.port}`;

    function request(path: string, method = "GET", body?: unknown) {
      return fetch(`${origin}${path}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }

    async function state(path: string): Promise<ProviderLogin> {
      const response = await request(path);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return response.json();
    }

    const page = await fetch(`${origin}/providers`);
    expect(await page.text()).toContain("Model providers");
    expect(page.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect((await fetch(`${origin}/providers.js`)).status).toBe(200);
    expect((await fetch(`${origin}/v1/providers`)).status).toBe(
      token ? 401 : 200,
    );
    const catalog = await (await request("/v1/providers")).json();
    expect(catalog.map(({ id }: { id: string }) => id)).toEqual(
      builtinProviders().map(({ id }) => id),
    );
    expect(catalog).toContainEqual(
      expect.objectContaining({ id: "openai", stored: null }),
    );
    await expect(stat(env.KAENO_AUTH_FILE)).rejects.toMatchObject({
      code: "ENOENT",
    });

    const connect = "/v1/providers/openai/login";
    const disconnect = "/v1/providers/openai/credential";
    const start = await request(connect, "POST", { type: "oauth" });
    expect(start.status).toBe(202);
    const path = `/v1/provider-logins/${(await start.json()).id}`;
    const choice = await vi.waitFor(async () => {
      const attempt = await state(path);
      assert(attempt.prompt?.type === "select");
      expect(attempt.events).toContainEqual(
        expect.objectContaining({ type: "auth_url" }),
      );
      return attempt.prompt;
    });
    expect((await request(connect, "POST", { type: "oauth" })).status).toBe(
      409,
    );
    expect((await request(disconnect, "DELETE")).status).toBe(409);
    expect(
      (
        await request(`${path}/answer`, "POST", {
          promptId: randomUUID(),
          value: "personal",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(`${path}/answer`, "POST", {
          promptId: choice.id,
          value: "other",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(`${path}/answer`, "POST", {
          promptId: choice.id,
          value: "personal",
        })
      ).status,
    ).toBe(200);
    const code = await vi.waitFor(async () => {
      const attempt = await state(path);
      assert(attempt.prompt?.type === "manual_code");
      return attempt.prompt;
    });
    expect(
      (
        await request(`${path}/answer`, "POST", {
          promptId: choice.id,
          value: "personal",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(`${path}/answer`, "POST", {
          promptId: code.id,
          value: "fake-auth-code",
        })
      ).status,
    ).toBe(200);
    await vi.waitFor(async () => {
      const attempt = await state(path);
      expect(attempt).toMatchObject({
        status: "connected",
        events: [],
        prompt: null,
      });
      expect(JSON.stringify(attempt)).not.toContain(access);
    });
    const listing = await (await request("/v1/providers")).text();
    expect(listing).not.toContain(access);
    expect(listing).not.toContain(refresh);
    expect(JSON.parse(listing)).toContainEqual(
      expect.objectContaining({ id: "openai", stored: "oauth" }),
    );
    expect((await models.getAuth("openai"))?.auth.apiKey).toBe(access);

    const reconnect = await request(connect, "POST", { type: "oauth" });
    const next = `/v1/provider-logins/${(await reconnect.json()).id}`;
    await vi.waitFor(async () =>
      expect((await state(next)).prompt).not.toBeNull(),
    );
    expect((await request(next, "DELETE")).status).toBe(200);
    await vi.waitFor(async () =>
      expect((await state(next)).status).toBe("cancelled"),
    );
    expect((await models.getAuth("openai"))?.auth.apiKey).toBe(access);

    const reopened = await openProviders(env);
    resources.defer(() => reopened.management.close());
    expect(await reopened.management.list()).toContainEqual(
      expect.objectContaining({ id: "openai", stored: "oauth" }),
    );
    expect((await reopened.models.getAuth("openai"))?.auth.apiKey).toBe(access);
    expect((await request(disconnect, "DELETE")).status).toBe(200);
    expect(await reopened.management.list()).toContainEqual(
      expect.objectContaining({ id: "openai", stored: null }),
    );
  },
);
