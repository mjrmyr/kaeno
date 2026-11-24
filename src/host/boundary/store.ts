import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Identities } from "./boundary.ts";
import { identitiesSchema } from "./protocol.ts";
import type { BoundarySources } from "./runtime.ts";

export const boundaryNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const sourceSchema = z
  .string()
  .min(1)
  .max(256 * 1024);
const secretInputSchema = z
  .object({
    value: z
      .string()
      .min(1)
      .max(64 * 1024),
  })
  .strict();

export interface BoundaryView {
  readonly name: string;
  readonly hash: string;
  readonly updatedAt: number;
}

const boundaryRow = z.object({
  name: z.string(),
  source: z.string(),
  hash: z.string(),
  updated_at: z.number(),
});

export class BoundaryStore implements BoundarySources {
  private readonly database: DatabaseSync;
  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec(`CREATE TABLE IF NOT EXISTS boundaries (
      name TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      hash TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS boundary_secrets (
      name TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS owner_identities (
      identity TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('owner', 'trusted'))
    ) STRICT`);
  }

  boundaries(): BoundaryView[] {
    return this.database
      .prepare(
        "SELECT name, source, hash, updated_at FROM boundaries ORDER BY name",
      )
      .all()
      .map((row) => {
        const parsed = boundaryRow.parse(row);
        return {
          name: parsed.name,
          hash: parsed.hash,
          updatedAt: parsed.updated_at,
        };
      });
  }

  boundary(name: string): { hash: string; source: string } | undefined {
    const row = this.database
      .prepare(
        "SELECT name, source, hash, updated_at FROM boundaries WHERE name = ?",
      )
      .get(name);
    if (!row) {
      return undefined;
    }
    const parsed = boundaryRow.parse(row);
    return { hash: parsed.hash, source: parsed.source };
  }

  putBoundary(name: string, source: unknown, now = Date.now()): BoundaryView {
    const view = {
      name: boundaryNameSchema.parse(name),
      hash: createHash("sha256")
        .update(sourceSchema.parse(source))
        .digest("hex"),
      updatedAt: now,
    };
    this.database
      .prepare(
        `INSERT INTO boundaries (name, source, hash, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET source = excluded.source, hash = excluded.hash, updated_at = excluded.updated_at`,
      )
      .run(view.name, sourceSchema.parse(source), view.hash, view.updatedAt);
    return view;
  }

  removeBoundary(name: string): boolean {
    return (
      this.database.prepare("DELETE FROM boundaries WHERE name = ?").run(name)
        .changes > 0
    );
  }

  secrets(): string[] {
    return this.database
      .prepare("SELECT name FROM boundary_secrets ORDER BY name")
      .all()
      .map((row) => z.object({ name: z.string() }).parse(row).name);
  }

  secret(name: string): string | undefined {
    const row = this.database
      .prepare("SELECT value FROM boundary_secrets WHERE name = ?")
      .get(name);
    return row ? z.object({ value: z.string() }).parse(row).value : undefined;
  }

  putSecret(name: string, input: unknown): { name: string } {
    const secret = boundaryNameSchema.parse(name);
    this.rotate(secret, secretInputSchema.parse(input).value);
    return { name: secret };
  }

  rotate(name: string, value: string): void {
    this.database
      .prepare(
        `INSERT INTO boundary_secrets (name, value) VALUES (?, ?)
         ON CONFLICT(name) DO UPDATE SET value = excluded.value`,
      )
      .run(name, value);
  }

  removeSecret(name: string): boolean {
    return (
      this.database
        .prepare("DELETE FROM boundary_secrets WHERE name = ?")
        .run(name).changes > 0
    );
  }

  identities(): Identities {
    const rows = this.database
      .prepare("SELECT identity, role FROM owner_identities ORDER BY identity")
      .all()
      .map((row) =>
        z
          .object({ identity: z.string(), role: z.enum(["owner", "trusted"]) })
          .parse(row),
      );
    return identitiesSchema.parse({
      owner: rows
        .filter((row) => row.role === "owner")
        .map((row) => row.identity),
      trusted: rows
        .filter((row) => row.role === "trusted")
        .map((row) => row.identity),
    });
  }

  putIdentities(input: unknown): Identities {
    const identities = identitiesSchema.parse(input);
    const overlap = identities.owner.filter((identity) =>
      identities.trusted.includes(identity),
    );
    if (overlap.length) {
      throw new Error(`${overlap.join(", ")} cannot be owner and trusted`);
    }
    this.database.exec("BEGIN");
    try {
      this.database.exec("DELETE FROM owner_identities");
      const insert = this.database.prepare(
        "INSERT INTO owner_identities (identity, role) VALUES (?, ?)",
      );
      for (const identity of identities.owner) {
        insert.run(identity, "owner");
      }
      for (const identity of identities.trusted) {
        insert.run(identity, "trusted");
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.identities();
  }
}
