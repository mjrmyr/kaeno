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
  })
  .strict();

export interface Endpoint {
  readonly name: string;
  readonly upstream: string;
  readonly headers: Readonly<Record<string, string>>;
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
});

function endpointOf(value: unknown): Endpoint {
  const parsed = row.parse(value);
  return {
    name: parsed.name,
    upstream: parsed.upstream,
    headers: z.record(z.string(), z.string()).parse(JSON.parse(parsed.headers)),
  };
}

function viewOf(endpoint: Endpoint): EndpointView {
  return {
    name: endpoint.name,
    upstream: endpoint.upstream,
    headers: Object.keys(endpoint.headers),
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
  }

  describe(): EndpointView[] {
    return this.database
      .prepare(
        "SELECT name, upstream, headers FROM egress_endpoints ORDER BY name",
      )
      .all()
      .map((found) => viewOf(endpointOf(found)));
  }

  get(name: string): Endpoint | undefined {
    const found = this.database
      .prepare(
        "SELECT name, upstream, headers FROM egress_endpoints WHERE name = ?",
      )
      .get(name);
    return found ? endpointOf(found) : undefined;
  }

  put(name: string, input: unknown): EndpointView {
    const endpoint = {
      name: endpointNameSchema.parse(name),
      ...endpointInputSchema.parse(input),
    };
    this.database
      .prepare(
        `INSERT INTO egress_endpoints (name, upstream, headers) VALUES (?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET upstream = excluded.upstream, headers = excluded.headers`,
      )
      .run(endpoint.name, endpoint.upstream, JSON.stringify(endpoint.headers));
    return viewOf(endpoint);
  }

  remove(name: string): boolean {
    return (
      this.database
        .prepare("DELETE FROM egress_endpoints WHERE name = ?")
        .run(name).changes > 0
    );
  }
}
