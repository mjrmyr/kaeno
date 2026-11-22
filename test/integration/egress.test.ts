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
  const gateway = new EgressGateway(store, "http://placeholder", (line) =>
    logs.push(line),
  );
  const base = await listen(gateway.server);
  const token = gateway.urlFor("work-7").slice("http://placeholder".length);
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
  expect(logs).toEqual(["work-7 POST zotero/api/users/1/items -> 200"]);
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

async function oauthGateway(upstreamUrl: string, tokenUrl: string) {
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("gmail", {
    upstream: `${upstreamUrl}/gmail/v1/users/me`,
    headers: {},
    oauth: {
      tokenUrl,
      clientId: "client-id",
      clientSecret: "client-secret-0123456789",
      refreshToken: "refresh-token-0123456789",
    },
  });
  const gateway = new EgressGateway(store, "http://placeholder");
  const base = await listen(gateway.server);
  const token = gateway.urlFor("work-7").slice("http://placeholder".length);
  return { store, sandbox: `${base}${token}` };
}

it("authorizes OAuth endpoints with a cached access token and refreshes it after upstream rejects it", async () => {
  let issued = 0;
  const tokens = await upstream((_req, res) => {
    issued += 1;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        access_token: `access-token-${issued}-0123456789`,
        expires_in: 3599,
      }),
    );
  });
  let accepted = 1;
  const target = await upstream((req, res) => {
    const expected = `access-token-${accepted}-0123456789`;
    if (req.headers.authorization !== `Bearer ${expected}`) {
      res.statusCode = 401;
      res.end();
      return;
    }
    res.end(`echo ${expected}`);
  });
  const { sandbox } = await oauthGateway(target.url, `${tokens.url}/token`);

  const first = await fetch(`${sandbox}/gmail/messages?q=from%3Abob`, {
    headers: { authorization: "Bearer forged" },
  });
  const cached = await fetch(`${sandbox}/gmail/labels`);
  accepted = 2;
  const rejected = await fetch(`${sandbox}/gmail/labels`);
  const refreshed = await fetch(`${sandbox}/gmail/labels`);

  expect(await first.text()).toBe("echo [redacted]");
  expect(cached.status).toBe(200);
  expect(rejected.status).toBe(401);
  expect(await refreshed.text()).toBe("echo [redacted]");
  expect(tokens.received).toHaveLength(2);
  expect(
    Object.fromEntries(new URLSearchParams(tokens.received[0]?.body)),
  ).toEqual({
    grant_type: "refresh_token",
    refresh_token: "refresh-token-0123456789",
    client_id: "client-id",
    client_secret: "client-secret-0123456789",
  });
  expect(target.received.map((request) => request.url)).toEqual([
    "/gmail/v1/users/me/messages?q=from%3Abob",
    "/gmail/v1/users/me/labels",
    "/gmail/v1/users/me/labels",
    "/gmail/v1/users/me/labels",
  ]);
});

it("reports a failed refresh without calling upstream and retries it next time", async () => {
  let fail = true;
  const tokens = await upstream((_req, res) => {
    res.setHeader("content-type", "application/json");
    if (fail) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: "invalid_grant" }));
      return;
    }
    res.end(JSON.stringify({ access_token: "access-token-0123456789" }));
  });
  const target = await upstream();
  const { sandbox } = await oauthGateway(target.url, `${tokens.url}/token`);

  const failed = await fetch(`${sandbox}/gmail/labels`);
  fail = false;
  const recovered = await fetch(`${sandbox}/gmail/labels`);

  expect(failed.status).toBe(502);
  expect(JSON.stringify(await failed.json())).not.toContain("refresh-token");
  expect(recovered.status).toBe(200);
  expect(target.received).toHaveLength(1);
});

it("stores OAuth credentials with the endpoint and lists only that it authorizes", async () => {
  const target = await upstream();
  const { store, sandbox } = await oauthGateway(
    target.url,
    "https://oauth2.googleapis.com/token",
  );

  const listing = await (await fetch(`${sandbox}/`)).text();
  expect(listing).not.toContain("client-secret");
  expect(JSON.parse(listing)).toEqual([
    {
      name: "gmail",
      upstream: `${target.url}/gmail/v1/users/me`,
      headers: ["authorization"],
    },
  ]);
  store.put("gmail", { upstream: target.url, headers: { "x-key": "k" } });
  expect(store.get("gmail")).toEqual({
    name: "gmail",
    upstream: target.url,
    headers: { "x-key": "k" },
  });
  expect(store.remove("gmail")).toBe(true);
  expect(store.describe()).toEqual([]);
});
