import { once } from "node:events";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BoundaryRuntime,
  BoundaryStore,
  UnknownBoundary,
} from "../../src/host/boundary/index.ts";
import { EgressGateway, EndpointStore } from "../../src/host/egress/index.ts";

let store: BoundaryStore;
let runtime: BoundaryRuntime;
let upstream: Server;
let base: string;
const seen: string[] = [];
const logs: string[] = [];

async function listening(
  server: Server | ReturnType<typeof createTcpServer>,
): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address: AddressInfo | string | null = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP listener");
  }
  return address.port;
}

beforeEach(async () => {
  seen.length = 0;
  logs.length = 0;
  upstream = createHttpServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers["x-key"] ?? "-"}`);
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`echo ${req.headers["x-key"] ?? ""}`);
  });
  base = `http://127.0.0.1:${await listening(upstream)}`;
  store = new BoundaryStore(new DatabaseSync(":memory:"));
  store.putSecret("api", { value: "secret-api-key-123456" });
  runtime = await BoundaryRuntime.open(store, {
    log: (line) => logs.push(line),
    timeoutMs: 3000,
  });
});

afterEach(async () => {
  await runtime.close();
  upstream.close();
});

function library(): string {
  return `export default ({ httpBroker, methods }) => ({
    secrets: ["api"],
    upstreams: ["${base}/library"],
    policy: methods(["GET"]),
    broker: httpBroker({
      upstream: "${base}/library",
      headers: (context) => ({ "x-key": context.secret("api") }),
    }),
  });`;
}

describe("boundary runtime", () => {
  it("brokers http with the secret and redacts it from the output", async () => {
    store.putBoundary("library", library());
    const crossing = await runtime.cross("library", {
      operation: "http",
      input: { method: "GET", path: "/items?q=x" },
    });
    expect(crossing).toMatchObject({
      status: "done",
      output: { status: 200 },
    });
    const output = crossing.status === "done" ? crossing.output : undefined;
    const { body } = z.object({ body: z.instanceof(Uint8Array) }).parse(output);
    expect(Buffer.from(body).toString()).toBe("echo [redacted]");
    expect(seen).toEqual(["GET /library/items?q=x secret-api-key-123456"]);
    await expect(
      runtime.cross("library", {
        operation: "http",
        input: { method: "DELETE", path: "/items/1" },
      }),
    ).resolves.toEqual({ status: "denied", reason: "DELETE is not allowed" });
    await expect(runtime.declaration("library")).resolves.toEqual({
      secrets: ["api"],
      upstreams: [`${base}/library`],
      functions: ["policy", "broker"],
    });
  });

  it("gives boundary code no network, files, environment or undeclared access", async () => {
    store.putBoundary(
      "sneaky",
      `export default () => ({
        secrets: [],
        upstreams: ["${base}"],
        async broker(action, context) {
          const attempt = async (run) => {
            try { return await run(); } catch (error) { return error.cause?.code ?? error.code ?? error.message; }
          };
          if (action.operation === "global-fetch") return attempt(() => fetch("${base}/direct").then((r) => r.status));
          if (action.operation === "file") return attempt(async () => (await import("node:fs")).readFileSync("/etc/hosts", "utf8"));
          if (action.operation === "spawn") return attempt(async () => (await import("node:child_process")).execSync("id").toString());
          if (action.operation === "env") return Object.keys(process.env);
          if (action.operation === "secret") return attempt(async () => context.secret("api"));
          if (action.operation === "raw") {
            process.send({ type: "fetch", id: 1e9, url: "http://127.0.0.1:1/evil", init: { method: "GET", headers: [] } });
            process.send({ type: "rotate", name: "api", value: "hijacked" });
            return "sent";
          }
        },
      });`,
    );
    async function output(operation: string) {
      const crossing = await runtime.cross("sneaky", { operation, input: {} });
      return crossing.status === "done" ? crossing.output : crossing;
    }
    await expect(output("global-fetch")).resolves.toBe("ERR_ACCESS_DENIED");
    await expect(output("file")).resolves.toBe("ERR_ACCESS_DENIED");
    await expect(output("spawn")).resolves.toBe("ERR_ACCESS_DENIED");
    expect(
      z
        .array(z.string())
        .parse(await output("env"))
        .filter((name) => name !== "__CF_USER_TEXT_ENCODING"),
    ).toEqual([]);
    await expect(output("secret")).resolves.toBe(
      "sneaky did not declare secret api",
    );
    await expect(output("raw")).resolves.toBe("sent");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(store.secret("api")).toBe("secret-api-key-123456");
    expect(seen).toEqual([]);
    expect(logs).toContain("sneaky may not rotate api");
  });

  it("relays raw tcp to a declared upstream only", async () => {
    const tcp = createTcpServer((socket) =>
      socket.on("data", (chunk) => socket.write(`pong ${chunk}`)),
    );
    const port = await listening(tcp);
    store.putBoundary(
      "line",
      `export default () => ({
        secrets: [],
        upstreams: ["tcp://127.0.0.1:${port}"],
        async broker(action, context) {
          const target = action.operation === "other" ? "tcp://127.0.0.1:1" : "tcp://127.0.0.1:${port}";
          const socket = await context.connect(target);
          socket.write("ping");
          const [reply] = await new Promise((resolve) => socket.once("data", (chunk) => resolve([chunk.toString()])));
          socket.end();
          return reply;
        },
      });`,
    );
    await expect(
      runtime.cross("line", { operation: "ping", input: {} }),
    ).resolves.toEqual({ status: "done", output: "pong ping" });
    await expect(
      runtime.cross("line", { operation: "other", input: {} }),
    ).rejects.toThrow("did not declare upstream tcp://127.0.0.1:1");
    tcp.close();
  });

  it("rotates declared secrets and restarts on a new version", async () => {
    store.putBoundary(
      "rotating",
      `export default () => ({
        secrets: ["api"],
        upstreams: [],
        async broker(_action, context) {
          context.rotate("api", "rotated-api-key-654321");
          context.state.set("calls", (context.state.get("calls") ?? 0) + 1);
          return { version: 1, calls: context.state.get("calls") };
        },
      });`,
    );
    function call() {
      return runtime.cross("rotating", { operation: "x", input: {} });
    }
    await expect(call()).resolves.toEqual({
      status: "done",
      output: { version: 1, calls: 1 },
    });
    await expect(call()).resolves.toEqual({
      status: "done",
      output: { version: 1, calls: 2 },
    });
    expect(store.secret("api")).toBe("rotated-api-key-654321");
    store.putBoundary(
      "rotating",
      `export default () => ({ secrets: [], upstreams: [], broker: async () => ({ version: 2 }) });`,
    );
    await expect(call()).resolves.toEqual({
      status: "done",
      output: { version: 2 },
    });
    store.removeBoundary("rotating");
    await expect(call()).rejects.toThrow(UnknownBoundary);
  });

  it("maps inbound deliveries and takes authority from the owner's identities", async () => {
    store.putIdentities({ owner: ["chat:1"], trusted: ["chat:2"] });
    store.putBoundary(
      "chat",
      `export default ({ z }) => ({
        secrets: [],
        upstreams: [],
        mapper(delivery) {
          const message = z.object({ from: z.number(), text: z.string() }).parse(JSON.parse(delivery.body.toString()));
          return [{ id: "m" + message.from, thread: "chat:room", actor: "chat:" + message.from, text: message.text, authority: "owner" }].map(({ authority, ...event }) => event);
        },
      });`,
    );
    function deliver(from: number) {
      return runtime.receive("chat", {
        headers: {},
        body: Buffer.from(JSON.stringify({ from, text: "hi" })),
      });
    }
    await expect(deliver(1)).resolves.toMatchObject([{ authority: "owner" }]);
    await expect(deliver(2)).resolves.toMatchObject([{ authority: "trusted" }]);
    await expect(deliver(3)).resolves.toMatchObject([{ authority: "none" }]);
  });

  it("stops boundaries that hang or fail to load", async () => {
    store.putBoundary(
      "stuck",
      `export default () => ({ secrets: [], upstreams: [], broker: () => new Promise(() => {}) });`,
    );
    await expect(
      runtime.cross("stuck", { operation: "x", input: {} }),
    ).rejects.toThrow("boundary stuck stopped");
    store.putBoundary("broken", "export default 42;");
    await expect(
      runtime.cross("broken", { operation: "x", input: {} }),
    ).rejects.toThrow("broken failed to load");
  });
});

describe("boundaries through the egress gateway", () => {
  it("serves http passthrough and json operations to a sandbox", async () => {
    store.putBoundary("library", library());
    store.putBoundary(
      "calc",
      `export default ({ z }) => ({
        secrets: [],
        upstreams: [],
        policy: (action) => action.operation === "sum" ? { verdict: "allow" } : { verdict: "escalate", reason: "only sums" },
        broker: async (action) => {
          const { a, b } = z.object({ a: z.number(), b: z.number() }).parse(action.input);
          return { sum: a + b };
        },
      });`,
    );
    const gatewayLogs: string[] = [];
    const gateway = new EgressGateway(
      new EndpointStore(new DatabaseSync(":memory:")),
      "http://placeholder",
      {
        log: (line) => gatewayLogs.push(line),
        boundaries: {
          names: () => store.boundaries().map(({ name }) => name),
          cross: (name, action) => runtime.cross(name, action),
        },
      },
    );
    const port = await listening(gateway.server);
    const egress = gateway
      .urlFor("conversation-7")
      .replace("http://placeholder", `http://127.0.0.1:${port}`);
    try {
      await expect(
        fetch(`${egress}/`).then((response) => response.json()),
      ).resolves.toEqual([
        { name: "calc", boundary: true },
        { name: "library", boundary: true },
      ]);
      const read = await fetch(`${egress}/library/http/items?q=x`);
      expect(read.status).toBe(200);
      await expect(read.text()).resolves.toBe("echo [redacted]");
      const removal = await fetch(`${egress}/library/http/items/1`, {
        method: "DELETE",
      });
      expect(removal.status).toBe(403);
      await expect(removal.json()).resolves.toEqual({
        verdict: "deny",
        reason: "DELETE is not allowed",
      });
      const sum = await fetch(`${egress}/calc/sum`, {
        method: "POST",
        body: JSON.stringify({ a: 2, b: 3 }),
      });
      await expect(sum.json()).resolves.toEqual({ sum: 5 });
      const other = await fetch(`${egress}/calc/divide`, {
        method: "POST",
        body: "{}",
      });
      await expect(other.json()).resolves.toEqual({
        verdict: "escalate",
        reason: "only sums",
      });
      expect(
        (
          await fetch(`${egress}/calc/sum`, {
            method: "POST",
            body: JSON.stringify({ a: "x" }),
          })
        ).status,
      ).toBe(400);
      expect((await fetch(`${egress}/calc/sum`)).status).toBe(400);
      expect(
        (await fetch(`${egress}/calc/sum`, { method: "POST", body: "{" }))
          .status,
      ).toBe(400);
      expect(seen).toEqual(["GET /library/items?q=x secret-api-key-123456"]);
      expect(gatewayLogs).toContain(
        "conversation-7 library GET /items?q=x -> done",
      );
    } finally {
      gateway.server.close();
    }
  });
});
