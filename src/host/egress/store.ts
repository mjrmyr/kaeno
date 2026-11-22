import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

export const endpointNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

const headerNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/)
  .transform((name) => name.toLowerCase());

export const endpointInputSchema = z
  .object({
    upstream: z.url({ protocol: /^https?$/ }).refine((value) => {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    }, "upstream must not carry credentials, a query or a fragment"),
    headers: z.record(headerNameSchema, z.string().min(1).max(8192)),
    oauth: z
      .object({
        tokenUrl: z.url({ protocol: /^https?$/ }),
        clientId: z.string().min(1).max(1024),
        clientSecret: z.string().min(1).max(1024),
        refreshToken: z.string().min(1).max(8192),
      })
      .strict()
      .optional(),
  })
  .strict();

export interface OAuthRefresh {
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
}

export interface Endpoint {
  readonly name: string;
  readonly upstream: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly oauth?: OAuthRefresh;
}

export interface EndpointView {
  readonly name: string;
  readonly upstream: string;
  readonly headers: readonly string[];
}

const row = z.object({
  name: z.string(),
  upstream: z.string(),
  headers: z.string(),
  token_url: z.string().nullable(),
  client_id: z.string().nullable(),
  client_secret: z.string().nullable(),
  refresh_token: z.string().nullable(),
});

const SELECT = `SELECT e.name, e.upstream, e.headers,
  o.token_url, o.client_id, o.client_secret, o.refresh_token
  FROM egress_endpoints e LEFT JOIN egress_oauth o ON o.name = e.name`;

function endpointOf(value: unknown): Endpoint {
  const parsed = row.parse(value);
  return {
    name: parsed.name,
    upstream: parsed.upstream,
    headers: z.record(z.string(), z.string()).parse(JSON.parse(parsed.headers)),
    ...(parsed.token_url &&
      parsed.client_id &&
      parsed.client_secret &&
      parsed.refresh_token && {
        oauth: {
          tokenUrl: parsed.token_url,
          clientId: parsed.client_id,
          clientSecret: parsed.client_secret,
          refreshToken: parsed.refresh_token,
        },
      }),
  };
}

function viewOf(endpoint: Endpoint): EndpointView {
  const headers = Object.keys(endpoint.headers);
  return {
    name: endpoint.name,
    upstream: endpoint.upstream,
    headers: endpoint.oauth ? [...headers, "authorization"] : headers,
  };
}

export class EndpointStore {
  private readonly database: DatabaseSync;
  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec(`CREATE TABLE IF NOT EXISTS egress_endpoints (
      name TEXT PRIMARY KEY,
      upstream TEXT NOT NULL,
      headers TEXT NOT NULL
    ) STRICT`);
    database.exec(`CREATE TABLE IF NOT EXISTS egress_oauth (
      name TEXT PRIMARY KEY,
      token_url TEXT NOT NULL,
      client_id TEXT NOT NULL,
      client_secret TEXT NOT NULL,
      refresh_token TEXT NOT NULL
    ) STRICT`);
  }

  describe(): EndpointView[] {
    return this.database
      .prepare(`${SELECT} ORDER BY e.name`)
      .all()
      .map((found) => viewOf(endpointOf(found)));
  }

  get(name: string): Endpoint | undefined {
    const found = this.database.prepare(`${SELECT} WHERE e.name = ?`).get(name);
    return found ? endpointOf(found) : undefined;
  }

  put(name: string, input: unknown): EndpointView {
    const endpoint: Endpoint = {
      name: endpointNameSchema.parse(name),
      ...endpointInputSchema.parse(input),
    };
    this.transaction(() => {
      this.database
        .prepare(
          `INSERT INTO egress_endpoints (name, upstream, headers) VALUES (?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET upstream = excluded.upstream, headers = excluded.headers`,
        )
        .run(
          endpoint.name,
          endpoint.upstream,
          JSON.stringify(endpoint.headers),
        );
      this.database
        .prepare("DELETE FROM egress_oauth WHERE name = ?")
        .run(endpoint.name);
      if (endpoint.oauth) {
        this.database
          .prepare(
            `INSERT INTO egress_oauth (name, token_url, client_id, client_secret, refresh_token)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(
            endpoint.name,
            endpoint.oauth.tokenUrl,
            endpoint.oauth.clientId,
            endpoint.oauth.clientSecret,
            endpoint.oauth.refreshToken,
          );
      }
    });
    return viewOf(endpoint);
  }

  remove(name: string): boolean {
    return this.transaction(() => {
      this.database
        .prepare("DELETE FROM egress_oauth WHERE name = ?")
        .run(name);
      return (
        this.database
          .prepare("DELETE FROM egress_endpoints WHERE name = ?")
          .run(name).changes > 0
      );
    });
  }

  private transaction<T>(work: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
