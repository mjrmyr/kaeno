import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

/** Typed journal only. Never feed conversation entries, memory tools or prompt sections here. */
export interface IndexEvent {
  sequence: number;
  at: number;
  kind: string;
  ref: string;
  text: string;
}
export interface HistoryHit {
  ref: string;
  event: string;
  kind: string;
  at: number;
  excerpt: string;
  citation: string;
}
export interface HistorySearch {
  query: string;
  kind?: string;
  ref?: string;
  cursor?: string;
  limit?: number;
}
const cursorSchema = z
  .object({
    version: z.literal(1),
    watermark: z.number().int().nonnegative(),
    after: z.number().int().nonnegative(),
    query: z.string(),
    kind: z.string().nullable(),
    ref: z.string().nullable(),
  })
  .strict();
type Cursor = z.infer<typeof cursorSchema>;
export interface SearchPage {
  items: HistoryHit[];
  nextCursor?: string;
  watermark: number;
}
function integer(value: number, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Expected integer between ${min} and ${max}`);
  }
  return value;
}

/** Literal terms, not an FTS expression. Operators, quotes and punctuation have no syntax. */
export function literalQuery(query: string): string {
  if (query.length > 512) {
    throw new Error("History query exceeds 512 characters");
  }
  const terms = query.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 16) ?? [];
  return terms.map((term) => `"${term}"`).join(" AND ");
}

/** Rebuildable projection in Kaeno's database; no dependency on durable's private schema. */
export class HistoryStore {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec(`
      CREATE TABLE IF NOT EXISTS history_projection_state (
        id INTEGER PRIMARY KEY CHECK (id = 1), sequence INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO history_projection_state VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS history_projection (
        sequence INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL,
        ref TEXT NOT NULL, text TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS history_projection_ref ON history_projection(ref, sequence);
      CREATE VIRTUAL TABLE IF NOT EXISTS history_projection_fts USING fts5(text);
    `);
  }

  /** Offline/in-process reset. Replays bounded batches from the authoritative journal. */
  reset(): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.exec(
        "DELETE FROM history_projection; DELETE FROM history_projection_fts; UPDATE history_projection_state SET sequence = 0 WHERE id = 1;",
      );
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  checkpoint(): number {
    return Number(
      this.database
        .prepare("SELECT sequence FROM history_projection_state WHERE id = 1")
        .get()?.sequence,
    );
  }

  /** Rows, FTS and checkpoint commit together. Replayed batches are harmless. */
  apply(events: readonly IndexEvent[], checkpoint: number): void {
    integer(checkpoint, 0, Number.MAX_SAFE_INTEGER);
    if (events.length > 100) {
      throw new Error("History batch exceeds 100 events");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const before = this.checkpoint();
      let previous = before;
      const insert = this.database.prepare(
        "INSERT INTO history_projection (sequence, at, kind, ref, text) VALUES (?, ?, ?, ?, ?)",
      );
      const fts = this.database.prepare(
        "INSERT INTO history_projection_fts (rowid, text) VALUES (?, ?)",
      );
      for (const event of events) {
        integer(event.sequence, 1, checkpoint);
        if (event.sequence <= before) {
          continue;
        }
        if (event.sequence !== previous + 1) {
          throw new Error("History journal gap");
        }
        insert.run(event.sequence, event.at, event.kind, event.ref, event.text);
        fts.run(event.sequence, event.text);
        previous = event.sequence;
      }
      if (checkpoint > before && checkpoint !== previous) {
        throw new Error("Checkpoint exceeds applied events");
      }
      this.database
        .prepare(
          "UPDATE history_projection_state SET sequence = max(sequence, ?) WHERE id = 1",
        )
        .run(checkpoint);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  /** Immutable sequence ordering + fixed watermark keeps pagination stable during ingestion. */
  search(options: HistorySearch): {
    items: HistoryHit[];
    nextCursor?: string;
    watermark: number;
  } {
    const query = literalQuery(options.query);
    const limit = integer(options.limit ?? 10, 1, 50);
    let cursor: Cursor = {
      version: 1,
      watermark: this.checkpoint(),
      after: 0,
      query,
      kind: options.kind ?? null,
      ref: options.ref ?? null,
    };
    if (options.cursor !== undefined) {
      if (options.cursor.length > 4096) {
        throw new Error("Invalid history cursor");
      }
      const value = cursorSchema.parse(
        JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")),
      );
      if (
        value.version !== 1 ||
        value.query !== query ||
        value.kind !== cursor.kind ||
        value.ref !== cursor.ref
      ) {
        throw new Error("History cursor does not match query");
      }
      integer(value.watermark, 0, this.checkpoint());
      integer(value.after, 0, value.watermark);
      cursor = value;
    }
    if (!query) {
      return { items: [], watermark: cursor.watermark };
    }
    const rows = this.database
      .prepare(
        `
      SELECT h.sequence, h.at, h.kind, h.ref, substr(h.text, 1, 320) AS excerpt
      FROM history_projection_fts f JOIN history_projection h ON h.sequence = f.rowid
      WHERE history_projection_fts MATCH ? AND h.sequence > ? AND h.sequence <= ?
        AND (? IS NULL OR h.kind = ?) AND (? IS NULL OR h.ref = ?)
      ORDER BY h.sequence LIMIT ?
    `,
      )
      .all(
        query,
        cursor.after,
        cursor.watermark,
        cursor.kind,
        cursor.kind,
        cursor.ref,
        cursor.ref,
        limit + 1,
      );
    const items = rows.slice(0, limit).map((row): HistoryHit => ({
      ref: String(row.ref),
      event: `history:${row.sequence}`,
      kind: String(row.kind),
      at: Number(row.at),
      excerpt: String(row.excerpt),
      citation: `history:${row.sequence}`,
    }));
    const last = rows[Math.min(rows.length, limit) - 1];
    return {
      items,
      watermark: cursor.watermark,
      ...(rows.length > limit && last
        ? {
            nextCursor: Buffer.from(
              JSON.stringify({ ...cursor, after: Number(last.sequence) }),
            ).toString("base64url"),
          }
        : {}),
    };
  }
}
