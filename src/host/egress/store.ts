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
    methods: z
      .array(z.string().regex(/^[A-Za-z]{1,32}$/))
      .min(1)
      .transform((methods) => [
        ...new Set(methods.map((method) => method.toUpperCase())),
      ])
      .optional(),
  })
  .strict();

export interface Endpoint {
  readonly name: string;
  readonly upstream: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly methods?: readonly string[];
}

export interface EndpointView {
  readonly name: string;
  readonly upstream: string;
  readonly headers: readonly string[];
  readonly methods?: readonly string[];
}

const row = z.object({
  name: z.string(),
  upstream: z.string(),
  headers: z.string(),
  methods: z.string().nullable(),
});

const SELECT = `SELECT e.name, e.upstream, e.headers, m.methods
  FROM egress_endpoints e LEFT JOIN egress_methods m ON m.name = e.name`;

function endpointOf(value: unknown): Endpoint {
  const parsed = row.parse(value);
  return {
    name: parsed.name,
    upstream: parsed.upstream,
    headers: z.record(z.string(), z.string()).parse(JSON.parse(parsed.headers)),
    ...(parsed.methods
      ? { methods: z.array(z.string()).parse(JSON.parse(parsed.methods)) }
      : {}),
  };
}

function viewOf(endpoint: Endpoint): EndpointView {
  return {
    name: endpoint.name,
    upstream: endpoint.upstream,
    headers: Object.keys(endpoint.headers),
    ...(endpoint.methods ? { methods: endpoint.methods } : {}),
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
    ) STRICT;
    CREATE TABLE IF NOT EXISTS egress_methods (
      name TEXT PRIMARY KEY,
      methods TEXT NOT NULL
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
    const endpoint = {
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
        .prepare("DELETE FROM egress_methods WHERE name = ?")
        .run(endpoint.name);
      if (endpoint.methods) {
        this.database
          .prepare("INSERT INTO egress_methods (name, methods) VALUES (?, ?)")
          .run(endpoint.name, JSON.stringify(endpoint.methods));
      }
    });
    return viewOf(endpoint);
  }

  remove(name: string): boolean {
    return this.transaction(() => {
      this.database
        .prepare("DELETE FROM egress_methods WHERE name = ?")
        .run(name);
      return (
        this.database
          .prepare("DELETE FROM egress_endpoints WHERE name = ?")
          .run(name).changes > 0
      );
    });
  }

  private transaction<T>(action: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
