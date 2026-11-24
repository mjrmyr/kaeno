import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { Transform, type TransformCallback } from "node:stream";
import { z } from "zod";
import {
  BoundaryViolation,
  redact,
  secretValues,
  UnknownBoundary,
  type Action,
  type Crossing,
} from "../boundary/index.ts";
import type { Endpoint, EndpointStore } from "./store.ts";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const MAX_BOUNDARY_BODY = 64 * 1024 * 1024;
const httpOutputSchema = z.object({
  status: z.number().int().min(200).max(599),
  headers: z.record(z.string(), z.string()),
  body: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
});

export interface CreatedThread {
  endpoint: string;
  method: string;
  path: RegExp;
  thread(body: unknown): string | undefined;
}

export interface EgressBoundaries {
  names(): string[];
  cross(name: string, action: Action): Promise<Crossing>;
}

export interface EgressGatewayOptions {
  log?: (line: string) => void;
  boundaries?: EgressBoundaries;
  created?: readonly CreatedThread[];
  follow?: (sandbox: string, thread: string) => Promise<void>;
}

export class EgressGateway {
  readonly server: Server;
  private readonly key = randomBytes(32);
  private readonly store: EndpointStore;
  private readonly base: string;
  private readonly log: (line: string) => void;
  private readonly created: readonly CreatedThread[];
  private readonly follow: (sandbox: string, thread: string) => Promise<void>;
  private readonly boundaries: EgressBoundaries | undefined;

  constructor(
    store: EndpointStore,
    base: string,
    options: EgressGatewayOptions = {},
  ) {
    this.store = store;
    this.base = base.replace(/\/+$/, "");
    this.log = options.log ?? (() => {});
    this.created = options.created ?? [];
    this.follow = options.follow ?? (async () => {});
    this.boundaries = options.boundaries;
    this.server = createServer((req, res) => this.handle(req, res));
  }

  urlFor(sandbox: string): string {
    return `${this.base}/${Buffer.from(sandbox).toString("base64url")}.${this.sign(sandbox)}`;
  }

  private sign(sandbox: string): string {
    return createHmac("sha256", this.key).update(sandbox).digest("base64url");
  }

  private sandboxOf(token: string): string | undefined {
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !signature || extra !== undefined) {
      return undefined;
    }
    const sandbox = Buffer.from(encoded, "base64url").toString();
    const expected = Buffer.from(this.sign(sandbox));
    const actual = Buffer.from(signature);
    return actual.length === expected.length &&
      timingSafeEqual(actual, expected)
      ? sandbox
      : undefined;
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    function reply(status: number, value: unknown): void {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    }
    const raw = req.url ?? "/";
    const queryAt = raw.indexOf("?");
    const path = queryAt === -1 ? raw : raw.slice(0, queryAt);
    const query = queryAt === -1 ? "" : raw.slice(queryAt);
    const [, token = "", name = "", ...rest] = path.split("/");
    const sandbox = this.sandboxOf(token);
    if (!sandbox) {
      return reply(401, { error: "Unknown egress token" });
    }
    if (!name) {
      return reply(200, [
        ...this.store.describe(),
        ...(this.boundaries?.names() ?? []).map((boundary) => ({
          name: boundary,
          boundary: true,
        })),
      ]);
    }
    if (this.boundaries?.names().includes(name)) {
      void this.crossBoundary(
        this.boundaries,
        sandbox,
        name,
        rest,
        query,
        req,
        res,
      );
      return;
    }
    const endpoint = this.store.get(name);
    if (!endpoint) {
      return reply(404, {
        error: `No egress endpoint "${name}"; ask the owner to configure it`,
      });
    }
    const target = targetOf(endpoint, rest, query);
    if (!target) {
      return reply(400, { error: "Path escapes the endpoint's upstream" });
    }
    const headers: OutgoingHttpHeaders = {};
    for (const [header, value] of Object.entries(req.headers)) {
      if (!HOP_BY_HOP.has(header) && header !== "host" && value !== undefined) {
        headers[header] = value;
      }
    }
    Object.assign(headers, endpoint.headers, {
      "accept-encoding": "identity",
    });
    const secrets = secretsOf(endpoint);
    const relative = `/${rest.join("/")}`;
    const created = this.created.find(
      (rule) =>
        rule.endpoint === name &&
        rule.method === req.method &&
        rule.path.test(relative),
    );
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const upstream = send(
      target,
      { method: req.method, headers, timeout: 300_000 },
      (response) => {
        this.log(
          `${sandbox} ${req.method} ${name}${target.pathname} -> ${response.statusCode}`,
        );
        res.writeHead(
          response.statusCode ?? 502,
          responseHeaders(response.headers, secrets),
        );
        if (created && response.statusCode === 201) {
          void this.followCreated(sandbox, created, response).then(
            (body) => res.end(redact(body, secrets)),
            () => res.destroy(),
          );
          return;
        }
        response.pipe(new Redactor(secrets)).pipe(res);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
    upstream.on("error", (error) => {
      this.log(`${sandbox} ${req.method} ${name} failed: ${error.message}`);
      if (res.headersSent) {
        res.destroy();
      } else {
        reply(502, { error: `Upstream ${target.host} failed` });
      }
    });
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  }

  private async crossBoundary(
    boundaries: EgressBoundaries,
    sandbox: string,
    name: string,
    rest: readonly string[],
    query: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    function reply(status: number, value: unknown): void {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    }
    const http = rest[0] === "http";
    const [operation = ""] = rest;
    if (!http && (rest.length !== 1 || req.method !== "POST")) {
      return reply(400, {
        error: `Call POST $KAENO_EGRESS_URL/${name}/<operation> with a JSON input, or any method on $KAENO_EGRESS_URL/${name}/http/<path>`,
      });
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk);
        if (size > MAX_BOUNDARY_BODY) {
          return reply(413, { error: "Request body too large" });
        }
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      const path = `/${rest.slice(1).join("/")}${query}`;
      const action: Action = http
        ? {
            operation: "http",
            input: {
              method: req.method ?? "GET",
              path,
              headers: requestHeaders(req.headers),
              ...(body.length ? { body: new Uint8Array(body) } : {}),
            },
          }
        : {
            operation,
            input: body.length ? JSON.parse(body.toString("utf8")) : {},
          };
      const crossing = await boundaries.cross(name, action);
      this.log(
        `${sandbox} ${name} ${http ? `${req.method} ${path}` : operation} -> ${crossing.status}`,
      );
      if (crossing.status !== "done") {
        return reply(403, {
          verdict: crossing.status === "denied" ? "deny" : "escalate",
          reason: crossing.reason,
        });
      }
      if (!http) {
        return reply(200, crossing.output ?? null);
      }
      const output = httpOutputSchema.parse(crossing.output);
      const headers: OutgoingHttpHeaders = {};
      for (const [header, value] of Object.entries(output.headers)) {
        if (!HOP_BY_HOP.has(header) && header !== "content-length") {
          headers[header] = value;
        }
      }
      res.writeHead(output.status, headers);
      res.end(Buffer.from(output.body));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`${sandbox} ${name} ${operation} failed: ${message}`);
      if (error instanceof UnknownBoundary) {
        return reply(404, { error: message });
      }
      if (
        error instanceof BoundaryViolation ||
        error instanceof z.ZodError ||
        error instanceof SyntaxError
      ) {
        return reply(400, { error: message });
      }
      reply(502, { error: `Boundary ${name} failed` });
    }
  }

  private async followCreated(
    sandbox: string,
    rule: CreatedThread,
    response: IncomingMessage,
  ): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of response) {
      chunks.push(Buffer.from(chunk));
    }
    const body = Buffer.concat(chunks);
    let thread: string | undefined;
    try {
      thread = rule.thread(JSON.parse(body.toString()));
    } catch {
      thread = undefined;
    }
    if (thread === undefined) {
      this.log(`${sandbox} created nothing to follow at ${rule.endpoint}`);
      return body;
    }
    try {
      await this.follow(sandbox, thread);
      this.log(`${sandbox} follows ${thread}`);
    } catch (error) {
      this.log(
        `${sandbox} could not follow ${thread}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return body;
  }
}

function targetOf(
  endpoint: Endpoint,
  rest: readonly string[],
  query: string,
): URL | undefined {
  for (const segment of rest) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\")
    ) {
      return undefined;
    }
  }
  const upstream = new URL(endpoint.upstream);
  const base = upstream.pathname.replace(/\/+$/, "");
  const target = new URL(
    `${upstream.origin}${base}${rest.length ? `/${rest.join("/")}` : ""}${query}`,
  );
  const inside =
    target.origin === upstream.origin &&
    (target.pathname === (base || "/") ||
      target.pathname.startsWith(`${base}/`));
  return inside ? target : undefined;
}

function secretsOf(endpoint: Endpoint): Buffer[] {
  return secretValues(Object.values(endpoint.headers));
}

function requestHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [header, value] of Object.entries(headers)) {
    if (
      !HOP_BY_HOP.has(header) &&
      !["host", "content-length", "accept-encoding"].includes(header) &&
      value !== undefined
    ) {
      result[header] = Array.isArray(value) ? value.join(", ") : value;
    }
  }
  return result;
}

function responseHeaders(
  headers: IncomingHttpHeaders,
  secrets: readonly Buffer[],
): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = {};
  for (const [header, value] of Object.entries(headers)) {
    if (
      HOP_BY_HOP.has(header) ||
      header === "content-length" ||
      value === undefined
    ) {
      continue;
    }
    result[header] = Array.isArray(value)
      ? value.map((each) => redact(Buffer.from(each), secrets).toString())
      : redact(Buffer.from(value), secrets).toString();
  }
  return result;
}

class Redactor extends Transform {
  private carry: Buffer = Buffer.alloc(0);
  private readonly secrets: readonly Buffer[];
  private readonly keep: number;

  constructor(secrets: readonly Buffer[]) {
    super();
    this.secrets = secrets;
    this.keep = Math.max(0, ...secrets.map((secret) => secret.length - 1));
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: TransformCallback,
  ): void {
    const data = redact(Buffer.concat([this.carry, chunk]), this.secrets);
    const cut = Math.max(0, data.length - this.keep);
    this.carry = data.subarray(cut);
    done(null, data.subarray(0, cut));
  }

  override _flush(done: TransformCallback): void {
    done(null, redact(this.carry, this.secrets));
  }
}

export const EGRESS_PROMPT =
  'Owner-configured egress endpoints and boundaries call external services with credentials you never see. `curl "$KAENO_EGRESS_URL/"` lists them. For an endpoint (name, upstream and the header names the host adds), call `$KAENO_EGRESS_URL/<name>/<path>` in place of `<upstream>/<path>`. Redirects are returned, not followed. A boundary (`"boundary": true`) runs owner-approved code that holds the credentials: call `$KAENO_EGRESS_URL/<name>/http/<path>` with any method for its HTTP API, or `POST $KAENO_EGRESS_URL/<name>/<operation>` with a JSON input for its other operations. A `403` carries `verdict` `deny` or `escalate` and a reason: report it rather than working around it. You cannot add or change endpoints or boundaries and never ask for credentials; when a task needs a new one, report which service it is, the narrowest upstream URL, which header carries the credential and in what format, and the least access the task needs.';
