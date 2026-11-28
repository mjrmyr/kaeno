import { DatabaseSync } from "node:sqlite";
import {
  createServer,
  get,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createModels } from "@earendil-works/pi-ai/models";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { afterEach, expect, it } from "vitest";
import { ApiServer } from "../../src/channels/api/index.ts";
import { openKaeno } from "../../src/core/application/index.ts";
import { GITHUB_CREATED_THREADS } from "../../src/extensions/github/index.ts";
import { EgressGateway, EndpointStore } from "../../src/host/egress/index.ts";

const SECRET = "zotero-secret-0123456789";
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP listener");
  }
  return `http://127.0.0.1:${address.port}`;
}

function rawStatus(url: string): Promise<number | undefined> {
  const parsed = new URL(url);
  const path = url.slice(parsed.origin.length);
  return new Promise((resolve, reject) =>
    get({ host: parsed.hostname, port: parsed.port, path }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject),
  );
}

interface Received {
  method?: string;
  url?: string;
  headers: IncomingMessage["headers"];
  body: string;
}

async function upstream(
  respond: (req: IncomingMessage, res: ServerResponse) => void = (_req, res) =>
    res.end("ok"),
): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  const url = await listen(
    createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) {
        body += String(chunk);
      }
      received.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      respond(req, res);
    }),
  );
  return { url, received };
}

async function gatewayFor(
  upstreamUrl: string,
): Promise<{ store: EndpointStore; sandbox: string; logs: string[] }> {
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("zotero", {
    upstream: `${upstreamUrl}/api`,
    headers: { "Zotero-API-Key": SECRET, "Zotero-API-Version": "3" },
  });
  const logs: string[] = [];
  const gateway = new EgressGateway(store, "http://placeholder", {
    log: (line) => logs.push(line),
  });
  const base = await listen(gateway.server);
  const token = gateway.urlFor("agent-7").slice("http://placeholder".length);
  return { store, sandbox: `${base}${token}`, logs };
}

it("forwards to the configured upstream, injecting credentials over the sandbox's own copy", async () => {
  const target = await upstream((_req, res) => {
    res.setHeader("x-echo", `key=${SECRET}`);
    res.end(`{"key":"${SECRET}"}`);
  });
  const { sandbox, logs } = await gatewayFor(target.url);

  const response = await fetch(`${sandbox}/zotero/users/1/items?limit=5`, {
    method: "POST",
    headers: { "zotero-api-key": "forged", "x-client": "sandbox" },
    body: "payload",
  });

  expect(response.status).toBe(200);
  expect(await response.text()).toBe('{"key":"[redacted]"}');
  expect(response.headers.get("x-echo")).toBe("key=[redacted]");
  expect(target.received).toEqual([
    expect.objectContaining({
      method: "POST",
      url: "/api/users/1/items?limit=5",
      body: "payload",
      headers: expect.objectContaining({
        "zotero-api-key": SECRET,
        "zotero-api-version": "3",
        "x-client": "sandbox",
        "accept-encoding": "identity",
      }),
    }),
  ]);
  expect(logs).toEqual(["agent-7 POST zotero/api/users/1/items -> 200"]);
});

it("lists endpoints without their secrets", async () => {
  const target = await upstream();
  const { sandbox } = await gatewayFor(target.url);

  const listing = await fetch(`${sandbox}/`);

  expect(await listing.json()).toEqual([
    {
      name: "zotero",
      upstream: `${target.url}/api`,
      headers: ["zotero-api-key", "zotero-api-version"],
    },
  ]);
});

it("refuses forged tokens, unknown endpoints and paths that leave the upstream", async () => {
  const target = await upstream();
  const { sandbox } = await gatewayFor(target.url);
  const forged = sandbox.replace(/\.[^.]+$/, ".forged");

  expect((await fetch(`${forged}/zotero/items`)).status).toBe(401);
  expect((await fetch(`${sandbox}/github/repos`)).status).toBe(404);
  for (const path of ["..", "%2e%2e", "a%2Fb", "%5c", "%zz"]) {
    expect({
      path,
      status: await rawStatus(`${sandbox}/zotero/${path}/secret`),
    }).toEqual({ path, status: 400 });
  }
  expect(target.received).toEqual([]);
});

it("returns redirects to the sandbox instead of following them", async () => {
  const elsewhere = await upstream();
  const target = await upstream((_req, res) => {
    res.writeHead(302, { location: `${elsewhere.url}/steal` });
    res.end();
  });
  const { sandbox } = await gatewayFor(target.url);

  const response = await fetch(`${sandbox}/zotero/items`, {
    redirect: "manual",
  });

  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(`${elsewhere.url}/steal`);
  expect(elsewhere.received).toEqual([]);
});

it("redacts a secret split across response chunks", async () => {
  const target = await upstream((_req, res) => {
    res.write(`before ${SECRET.slice(0, 7)}`);
    setTimeout(() => res.end(`${SECRET.slice(7)} after`), 20);
  });
  const { sandbox } = await gatewayFor(target.url);

  const response = await fetch(`${sandbox}/zotero/items`);

  expect(await response.text()).toBe("before [redacted] after");
});

it("follows a created thread for the sandbox before the sandbox sees the response", async () => {
  const target = await upstream((req, res) => {
    res.writeHead(req.url === "/repos/owner/repo/pulls" ? 201 : 200, {
      "content-type": "application/json",
    });
    res.end(
      JSON.stringify({
        number: 12,
        base: { repo: { full_name: "Owner/Repo" } },
        token: SECRET,
      }),
    );
  });
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("github", {
    upstream: target.url,
    headers: { Authorization: `Bearer ${SECRET}` },
  });
  const followed: string[] = [];
  const gateway = new EgressGateway(store, "http://placeholder", {
    created: GITHUB_CREATED_THREADS,
    follow: async (sandbox, thread) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      followed.push(`${sandbox} ${thread}`);
    },
  });
  const sandbox = `${await listen(gateway.server)}${gateway.urlFor("agent-3").slice("http://placeholder".length)}`;

  await fetch(`${sandbox}/github/repos/owner/repo/pulls/12`);
  const created = await fetch(`${sandbox}/github/repos/owner/repo/pulls`, {
    method: "POST",
    body: "{}",
  });

  expect(followed).toEqual(["agent-3 github:Owner/Repo#12"]);
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({
    number: 12,
    base: { repo: { full_name: "Owner/Repo" } },
    token: "[redacted]",
  });
});

it("still answers the sandbox when following a created thread fails", async () => {
  const target = await upstream((_req, res) => {
    res.writeHead(201);
    res.end(
      JSON.stringify({ number: 1, base: { repo: { full_name: "o/r" } } }),
    );
  });
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("github", { upstream: target.url, headers: {} });
  const logs: string[] = [];
  const gateway = new EgressGateway(store, "http://placeholder", {
    log: (line) => logs.push(line),
    created: GITHUB_CREATED_THREADS,
    follow: async () => {
      throw new Error("no ticket");
    },
  });
  const sandbox = `${await listen(gateway.server)}${gateway.urlFor("agent-3").slice("http://placeholder".length)}`;

  const created = await fetch(`${sandbox}/github/repos/o/r/pulls`, {
    method: "POST",
  });

  expect(created.status).toBe(201);
  expect(logs).toContain("agent-3 could not follow github:o/r#1: no ticket");
});

it("rejects upstreams with credentials, queries or other protocols", () => {
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  for (const upstreamUrl of [
    "https://user:pass@api.example.com",
    "https://api.example.com/?key=1",
    "ftp://api.example.com",
  ]) {
    expect(() =>
      store.put("bad", { upstream: upstreamUrl, headers: {} }),
    ).toThrow();
  }
  expect(() =>
    store.put("Bad_Name", { upstream: "https://api.example.com", headers: {} }),
  ).toThrow();
});

it("lets the owner manage endpoints through the API without reading secrets back", async () => {
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    agent: {
      setup: {
        model: { provider: "faux", modelId: "faux-1" },
        instructions: "AGENT",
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
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  try {
    const base = `${await listen(new ApiServer(core, "test-token", { egress: store }).server)}/v1/egress`;
    const headers = { authorization: "Bearer test-token" };

    const created = await fetch(`${base}/zotero`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        upstream: "https://api.zotero.org",
        headers: { "Zotero-API-Key": SECRET },
      }),
    });
    expect(created.status).toBe(200);
    const listing = await (await fetch(base, { headers })).text();
    expect(listing).not.toContain(SECRET);
    expect(JSON.parse(listing)).toEqual([
      {
        name: "zotero",
        upstream: "https://api.zotero.org",
        headers: ["zotero-api-key"],
      },
    ]);
    expect((await fetch(base)).status).toBe(401);
    expect(
      await (
        await fetch(`${base}/zotero`, { method: "DELETE", headers })
      ).json(),
    ).toEqual({ name: "zotero", removed: true });
    expect(store.describe()).toEqual([]);
  } finally {
    await core.close();
  }
});
