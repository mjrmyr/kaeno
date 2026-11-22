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
import type { Endpoint, EndpointStore, OAuthRefresh } from "./store.ts";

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
const MIN_REDACTED_LENGTH = 12;
const REDACTED = Buffer.from("[redacted]");
const TOKEN_MARGIN_MS = 60_000;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().default(3600),
});

interface AccessToken {
  readonly value: string;
  readonly expiresAt: number;
}

export class EgressGateway {
  readonly server: Server;
  private readonly key = randomBytes(32);
  private readonly store: EndpointStore;
  private readonly base: string;
  private readonly log: (line: string) => void;
  private readonly tokens = new Map<string, Promise<AccessToken>>();

  constructor(
    store: EndpointStore,
    base: string,
    log: (line: string) => void = () => {},
  ) {
    this.store = store;
    this.base = base.replace(/\/+$/, "");
    this.log = log;
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        this.log(`handler failed: ${String(error)}`);
        res.destroy();
      });
    });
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

  private accessToken(oauth: OAuthRefresh): Promise<AccessToken> {
    const cached = this.tokens.get(oauth.refreshToken);
    if (cached) {
      return cached;
    }
    const pending = refresh(oauth);
    this.tokens.set(oauth.refreshToken, pending);
    pending.then(
      (token) =>
        setTimeout(
          () => this.expire(oauth, pending),
          Math.max(0, token.expiresAt - Date.now() - TOKEN_MARGIN_MS),
        ).unref(),
      () => this.expire(oauth, pending),
    );
    return pending;
  }

  private expire(oauth: OAuthRefresh, token: Promise<AccessToken>): void {
    if (this.tokens.get(oauth.refreshToken) === token) {
      this.tokens.delete(oauth.refreshToken);
    }
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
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
      return reply(200, this.store.describe());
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
    const access = endpoint.oauth && this.accessToken(endpoint.oauth);
    let granted: AccessToken | undefined;
    if (access) {
      try {
        granted = await access;
      } catch (error) {
        this.log(`${sandbox} ${name} token refresh failed: ${String(error)}`);
        return reply(502, {
          error: `Could not refresh the access token for "${name}"; ask the owner to reauthorize it`,
        });
      }
      headers.authorization = `Bearer ${granted.value}`;
    }
    const secrets = secretsOf(endpoint, granted);
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    const upstream = send(
      target,
      { method: req.method, headers, timeout: 300_000 },
      (response) => {
        this.log(
          `${sandbox} ${req.method} ${name}${target.pathname} -> ${response.statusCode}`,
        );
        if (endpoint.oauth && access && response.statusCode === 401) {
          this.expire(endpoint.oauth, access);
        }
        res.writeHead(
          response.statusCode ?? 502,
          responseHeaders(response.headers, secrets),
        );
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

async function refresh(oauth: OAuthRefresh): Promise<AccessToken> {
  const response = await fetch(oauth.tokenUrl, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: oauth.refreshToken,
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
    }),
  });
  const body: unknown = await response.json().catch(() => undefined);
  const granted = tokenResponseSchema.safeParse(body);
  if (!response.ok || !granted.success) {
    const reason = z.object({ error: z.string() }).safeParse(body);
    throw new Error(
      `HTTP ${response.status}${reason.success ? ` ${reason.data.error}` : ""}`,
    );
  }
  return {
    value: granted.data.access_token,
    expiresAt: Date.now() + granted.data.expires_in * 1000,
  };
}

function secretsOf(endpoint: Endpoint, token?: AccessToken): Buffer[] {
  const values = Object.values(endpoint.headers).flatMap((value) => {
    const scheme = /^[A-Za-z]+ (.+)$/.exec(value);
    return scheme ? [value, scheme[1]] : [value];
  });
  if (endpoint.oauth) {
    values.push(endpoint.oauth.clientSecret, endpoint.oauth.refreshToken);
  }
  if (token) {
    values.push(token.value);
  }
  return values
    .filter((value) => value.length >= MIN_REDACTED_LENGTH)
    .sort((left, right) => right.length - left.length)
    .map((value) => Buffer.from(value));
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

function redact(data: Buffer, secrets: readonly Buffer[]): Buffer {
  let current = data;
  for (const secret of secrets) {
    let index = current.indexOf(secret);
    if (index === -1) {
      continue;
    }
    const parts: Buffer[] = [];
    let start = 0;
    while (index !== -1) {
      parts.push(current.subarray(start, index), REDACTED);
      start = index + secret.length;
      index = current.indexOf(secret, start);
    }
    parts.push(current.subarray(start));
    current = Buffer.concat(parts);
  }
  return current;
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
  'Owner-configured egress endpoints call external services with credentials you never see. `curl "$KAENO_EGRESS_URL/"` lists them: name, upstream and the header names the host adds. Call `$KAENO_EGRESS_URL/<name>/<path>` in place of `<upstream>/<path>`. Redirects are returned, not followed. You cannot add or change endpoints and never ask for credentials; when a task needs a new one, report which service it is, the narrowest upstream URL, which header carries the credential and in what format, and the least access the task needs.';
