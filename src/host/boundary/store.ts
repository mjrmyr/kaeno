import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { Identities } from "./boundary.ts";
import { identitiesSchema } from "./protocol.ts";
import type { BoundaryStorage } from "./runtime.ts";

const nameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
const boundaryNameSchema = nameSchema.refine((name) => name !== "proposals", {
  message: "proposals is reserved for proposing boundaries",
});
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
const boundaryRowSchema = z.object({
  name: z.string(),
  source: z.string(),
  hash: z.string(),
  updated_at: z.number(),
});
const proposalRowSchema = z.object({
  name: z.string(),
  source: z.string(),
  hash: z.string(),
  proposed_by: z.string(),
  proposed_at: z.number(),
});
const identityRowSchema = z.object({
  identity: z.string(),
  role: z.enum(["owner", "trusted"]),
});

export interface BoundarySummary {
  readonly name: string;
  readonly hash: string;
  readonly updatedAt: number;
}

export interface BoundaryProposal {
  readonly name: string;
  readonly hash: string;
  readonly source: string;
  readonly proposedBy: string;
  readonly proposedAt: number;
}

export interface BoundarySource {
  readonly name: string;
  readonly hash: string;
  readonly source: string;
}

export function parseBoundarySource(
  name: string,
  source: unknown,
): BoundarySource {
  const parsedSource = sourceSchema.parse(source);
  return {
    name: boundaryNameSchema.parse(name),
    hash: createHash("sha256").update(parsedSource).digest("hex"),
    source: parsedSource,
  };
}

function readProposalRow(row: unknown): BoundaryProposal {
  const proposal = proposalRowSchema.parse(row);
  return {
    name: proposal.name,
    hash: proposal.hash,
    source: proposal.source,
    proposedBy: proposal.proposed_by,
    proposedAt: proposal.proposed_at,
  };
}

export class BoundaryStore implements BoundaryStorage {
  private readonly database: DatabaseSync;
  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec(`CREATE TABLE IF NOT EXISTS boundaries (
      name TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      hash TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS boundary_proposals (
      name TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      hash TEXT NOT NULL,
      proposed_by TEXT NOT NULL,
      proposed_at INTEGER NOT NULL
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

  listBoundaries(): BoundarySummary[] {
    return this.database
      .prepare(
        "SELECT name, source, hash, updated_at FROM boundaries ORDER BY name",
      )
      .all()
      .map((row) => {
        const boundary = boundaryRowSchema.parse(row);
        return {
          name: boundary.name,
          hash: boundary.hash,
          updatedAt: boundary.updated_at,
        };
      });
  }

  readBoundary(name: string): { hash: string; source: string } | undefined {
    const row = this.database
      .prepare(
        "SELECT name, source, hash, updated_at FROM boundaries WHERE name = ?",
      )
      .get(name);
    if (!row) {
      return undefined;
    }
    const boundary = boundaryRowSchema.parse(row);
    return { hash: boundary.hash, source: boundary.source };
  }

  putBoundary(
    name: string,
    source: unknown,
    now = Date.now(),
  ): BoundarySummary {
    const boundary = parseBoundarySource(name, source);
    this.writeBoundary(boundary, now);
    return { name: boundary.name, hash: boundary.hash, updatedAt: now };
  }

  listProposals(): Omit<BoundaryProposal, "source">[] {
    return this.database
      .prepare(
        "SELECT name, source, hash, proposed_by, proposed_at FROM boundary_proposals ORDER BY name",
      )
      .all()
      .map((row) => {
        const { source: _source, ...summary } = readProposalRow(row);
        return summary;
      });
  }

  readProposal(name: string): BoundaryProposal | undefined {
    const row = this.database
      .prepare(
        "SELECT name, source, hash, proposed_by, proposed_at FROM boundary_proposals WHERE name = ?",
      )
      .get(name);
    return row ? readProposalRow(row) : undefined;
  }

  putProposal(
    boundary: BoundarySource,
    proposedBy: string,
    now = Date.now(),
  ): BoundaryProposal {
    this.database
      .prepare(
        `INSERT INTO boundary_proposals (name, source, hash, proposed_by, proposed_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET source = excluded.source, hash = excluded.hash, proposed_by = excluded.proposed_by, proposed_at = excluded.proposed_at`,
      )
      .run(boundary.name, boundary.source, boundary.hash, proposedBy, now);
    return { ...boundary, proposedBy, proposedAt: now };
  }

  approveProposal(
    name: string,
    hash: string,
    now = Date.now(),
  ): BoundarySummary {
    const proposal = this.readProposal(name);
    if (!proposal) {
      throw new Error(`No proposal for boundary ${name}`);
    }
    if (proposal.hash !== hash) {
      throw new Error(
        `The proposal for ${name} is ${proposal.hash}, not ${hash}; review it again`,
      );
    }
    this.database.exec("BEGIN");
    try {
      this.writeBoundary(proposal, now);
      this.removeProposal(name);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return { name, hash, updatedAt: now };
  }

  removeProposal(name: string): boolean {
    return (
      this.database
        .prepare("DELETE FROM boundary_proposals WHERE name = ?")
        .run(name).changes > 0
    );
  }

  private writeBoundary(boundary: BoundarySource, now: number): void {
    this.database
      .prepare(
        `INSERT INTO boundaries (name, source, hash, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET source = excluded.source, hash = excluded.hash, updated_at = excluded.updated_at`,
      )
      .run(boundary.name, boundary.source, boundary.hash, now);
  }

  removeBoundary(name: string): boolean {
    return (
      this.database.prepare("DELETE FROM boundaries WHERE name = ?").run(name)
        .changes > 0
    );
  }

  listSecretNames(): string[] {
    return this.database
      .prepare("SELECT name FROM boundary_secrets ORDER BY name")
      .all()
      .map((row) => z.object({ name: z.string() }).parse(row).name);
  }

  readSecret(name: string): string | undefined {
    const row = this.database
      .prepare("SELECT value FROM boundary_secrets WHERE name = ?")
      .get(name);
    return row ? z.object({ value: z.string() }).parse(row).value : undefined;
  }

  putSecret(name: string, input: unknown): { name: string } {
    const secretName = nameSchema.parse(name);
    this.writeSecret(secretName, secretInputSchema.parse(input).value);
    return { name: secretName };
  }

  writeSecret(name: string, value: string): void {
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

  readIdentities(): Identities {
    const rows = this.database
      .prepare("SELECT identity, role FROM owner_identities ORDER BY identity")
      .all()
      .map((row) => identityRowSchema.parse(row));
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
    const inBothRoles = identities.owner.filter((identity) =>
      identities.trusted.includes(identity),
    );
    if (inBothRoles.length) {
      throw new Error(`${inBothRoles.join(", ")} cannot be owner and trusted`);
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
    return this.readIdentities();
  }
}
