import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { z } from "zod";
import {
  entryOf,
  LIMITS,
  MemoryConflict,
  memoryPrompt,
  windowOf,
  type MemoryContent,
  type MemoryEntry,
  type MemoryQuery,
  type MemoryPage,
  type MemorySummary,
  type MemoryWindow,
} from "./memory.ts";

const rowSchema = z.object({
  id: z.string(),
  kind: z.enum(["preference", "memory"]),
  title: z.string().nullable(),
  text: z.string(),
  saved_at: z.number(),
  created_at: z.number(),
  updated_at: z.number(),
  version: z.number(),
  always_active: z.number(),
});
function record(row: unknown): MemoryEntry {
  const parsed = rowSchema.parse(row);
  return {
    id: parsed.id,
    kind: parsed.kind,
    title: parsed.title,
    text: parsed.text,
    savedAt: parsed.saved_at,
    createdAt: parsed.created_at,
    updatedAt: parsed.updated_at,
    version: parsed.version,
    alwaysActive: parsed.always_active === 1,
  };
}
const cursorSchema = z.object({
  revision: z.number().int(),
  key: z.string(),
  query: z.string(),
  rank: z.number(),
});

/** Single SQL authority. FTS is external-content with secure deletion, never a second content copy. */
export class MemoryStore {
  private readonly database: DatabaseSync;
  constructor(database: DatabaseSync) {
    this.database = database;
    const mode = database.prepare("PRAGMA journal_mode").get();
    if (mode?.journal_mode === "wal") {
      throw new Error("Owner memory requires rollback journaling, not WAL");
    }
    database.exec("PRAGMA secure_delete = ON");
    this.transaction(() => {
      database.exec(`CREATE TABLE IF NOT EXISTS memory_entries (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('preference','memory')), title TEXT, text TEXT NOT NULL, saved_at INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS memory_schema (version INTEGER NOT NULL) STRICT;`);
      const schema = database
        .prepare("SELECT version FROM memory_schema")
        .get();
      if (!schema) {
        database.exec(`ALTER TABLE memory_entries ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE memory_entries ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE memory_entries ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE memory_entries ADD COLUMN always_active INTEGER NOT NULL DEFAULT 0;
          UPDATE memory_entries SET created_at=saved_at, updated_at=saved_at, always_active=(kind='preference');
          CREATE TABLE memory_receipts (operation TEXT PRIMARY KEY, result TEXT NOT NULL) STRICT;
          INSERT INTO memory_receipts SELECT 'save:' || id, id FROM memory_entries;
          CREATE TABLE memory_meta (singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL, total INTEGER NOT NULL) STRICT;
          INSERT INTO memory_meta SELECT 1, 1, count(*) FROM memory_entries;
          CREATE INDEX memory_kind_id ON memory_entries(kind,id);
          CREATE INDEX memory_active ON memory_entries(always_active,id);
          CREATE VIRTUAL TABLE memory_fts USING fts5(title,text,content='memory_entries',content_rowid='rowid', tokenize='unicode61');
          INSERT INTO memory_fts(memory_fts,rank) VALUES('secure-delete',1);
          INSERT INTO memory_fts(memory_fts) VALUES('rebuild');
          CREATE TRIGGER memory_insert AFTER INSERT ON memory_entries BEGIN
            INSERT INTO memory_fts(rowid,title,text) VALUES(new.rowid,new.title,new.text);
            UPDATE memory_meta SET revision=revision+1,total=total+1; END;
          CREATE TRIGGER memory_delete AFTER DELETE ON memory_entries BEGIN
            INSERT INTO memory_fts(memory_fts,rowid,title,text) VALUES('delete',old.rowid,old.title,old.text);
            UPDATE memory_meta SET revision=revision+1,total=total-1; END;
          CREATE TRIGGER memory_update AFTER UPDATE ON memory_entries BEGIN
            INSERT INTO memory_fts(memory_fts,rowid,title,text) VALUES('delete',old.rowid,old.title,old.text);
            INSERT INTO memory_fts(rowid,title,text) VALUES(new.rowid,new.title,new.text);
            UPDATE memory_meta SET revision=revision+1; END;
          INSERT INTO memory_schema VALUES(1);`);
        this.assertActiveBudget();
      } else if (schema.version !== 1 && schema.version !== 2) {
        throw new Error("Unsupported memory schema version");
      }
      if (!schema || schema.version === 1) {
        database.exec(`ALTER TABLE memory_entries ADD COLUMN text_units INTEGER NOT NULL DEFAULT 0;
          CREATE TABLE memory_offsets (id TEXT NOT NULL, utf16 INTEGER NOT NULL, codepoint INTEGER NOT NULL, PRIMARY KEY(id,utf16)) STRICT;
          CREATE TRIGGER memory_offsets_delete AFTER DELETE ON memory_entries BEGIN DELETE FROM memory_offsets WHERE id=old.id; END;`);
        // One-time streaming migration; ordinary reads/mutations never scan the corpus.
        for (const row of database
          .prepare("SELECT id,text FROM memory_entries")
          .iterate()) {
          database
            .prepare("UPDATE memory_entries SET text_units=? WHERE id=?")
            .run(String(row.text).length, row.id);
          this.indexOffsets(String(row.id), String(row.text));
        }
        database.exec("UPDATE memory_schema SET version=2");
      }
      // Fail closed on builds without FTS secure-delete support, including reopened stores.
      database.exec(
        "INSERT INTO memory_fts(memory_fts,rank) VALUES('secure-delete',1)",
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
  stats(): { total: number; revision: number } {
    return z
      .object({ total: z.number(), revision: z.number() })
      .parse(
        this.database
          .prepare("SELECT total,revision FROM memory_meta WHERE singleton=1")
          .get(),
      );
  }
  private activeSize(): number {
    const row = this.database
      .prepare(
        "SELECT coalesce(sum(length(CAST(text AS BLOB))+length(CAST(id AS BLOB))+4),0) AS size FROM memory_entries WHERE always_active=1",
      )
      .get();
    return Number(row?.size);
  }
  private assertActiveBudget(): void {
    if (this.activeSize() > LIMITS.active) {
      throw new Error(
        `Always-active preferences exceed ${LIMITS.active} budget; deactivate or shorten preferences through the owner API. No preferences were discarded.`,
      );
    }
  }
  get(id: string): MemoryEntry | undefined {
    const row = this.database
      .prepare("SELECT * FROM memory_entries WHERE id=?")
      .get(id);
    return row ? record(row) : undefined;
  }
  read(
    id: string,
    offset = 0,
    maxChars: number = LIMITS.page,
    version?: number,
  ): MemoryWindow | undefined {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(maxChars) ||
      maxChars < 2 ||
      maxChars > LIMITS.page
    ) {
      throw new Error("Invalid memory window");
    }
    const row = this.database
      .prepare(
        "SELECT id,kind,title,'' AS text,saved_at,created_at,updated_at,version,always_active,text_units FROM memory_entries WHERE id=?",
      )
      .get(id);
    if (!row) {
      return undefined;
    }
    const entry = record(row);
    if (
      (offset > 0 && version === undefined) ||
      (version !== undefined && version !== entry.version)
    ) {
      throw new MemoryConflict(
        "Continuation requires the current entry version",
      );
    }
    const totalChars = Number(row.text_units);
    if (offset >= totalChars) {
      return { ...entry, text: "", offset, totalChars };
    }
    const anchor = this.database
      .prepare(
        "SELECT utf16,codepoint FROM memory_offsets WHERE id=? AND utf16<=? ORDER BY utf16 DESC LIMIT 1",
      )
      .get(id, offset);
    if (!anchor) {
      throw new Error("Missing memory offset index");
    }
    const base = Number(anchor.utf16);
    // SQLite substr counts codepoints, JS counts UTF-16. Sparse numeric anchors permit bounded materialization without copying content into chunks.
    const fragment = this.database
      .prepare("SELECT substr(text,?,?) AS text FROM memory_entries WHERE id=?")
      .get(Number(anchor.codepoint) + 1, maxChars + 4098, id);
    const page = windowOf(
      { ...entry, text: String(fragment?.text ?? "") },
      offset - base,
      maxChars,
      entry.version,
    );
    const next = offset + page.text.length;
    return {
      ...entry,
      text: page.text,
      offset,
      totalChars,
      ...(next < totalChars ? { nextOffset: next } : {}),
    };
  }
  private indexOffsets(id: string, text: string): void {
    this.database.prepare("DELETE FROM memory_offsets WHERE id=?").run(id);
    const insert = this.database.prepare(
      "INSERT INTO memory_offsets VALUES(?,?,?)",
    );
    insert.run(id, 0, 0);
    let units = 0;
    let points = 0;
    let previous = 0;
    for (const character of text) {
      units += character.length;
      points++;
      if (units - previous >= 4096) {
        insert.run(id, units, points);
        previous = units;
      }
    }
  }

  save(
    change: MemoryContent & {
      id: string;
      savedAt: number;
      replaces?: string;
      expectedVersion?: number;
    },
  ): string {
    return this.transaction(() => {
      const operation = `save:${change.id}`;
      const receipt = this.database
        .prepare("SELECT result FROM memory_receipts WHERE operation=?")
        .get(operation);
      if (receipt) {
        return String(receipt.result);
      }
      const content = entryOf(change);
      if (change.replaces !== undefined) {
        const previous = this.read(change.replaces, 0, 2);
        if (!previous) {
          throw new Error(`No entry ${change.replaces} to replace`);
        }
        this.checkVersion(previous, change.expectedVersion);
        this.database
          .prepare("DELETE FROM memory_entries WHERE id=?")
          .run(change.replaces);
      }
      this.database
        .prepare(
          "INSERT INTO memory_entries(id,kind,title,text,saved_at,created_at,updated_at,version,always_active,text_units) VALUES(?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          change.id,
          content.kind,
          content.title ?? null,
          content.text,
          change.savedAt,
          change.savedAt,
          change.savedAt,
          this.stats().revision + 1,
          content.alwaysActive ? 1 : 0,
          content.text.length,
        );
      this.indexOffsets(change.id, content.text);
      // Retain the new preference even when it cannot be activated. The tool reports the actual coverage.
      if (this.activeSize() > LIMITS.active) {
        this.database
          .prepare("UPDATE memory_entries SET always_active=0 WHERE id=?")
          .run(change.id);
      }
      this.assertActiveBudget();
      this.database
        .prepare("INSERT INTO memory_receipts VALUES(?,?)")
        .run(operation, change.id);
      return change.id;
    });
  }
  private checkVersion(
    entry: Pick<MemoryEntry, "id" | "version">,
    expected?: number,
  ): void {
    if (expected === undefined || entry.version !== expected) {
      throw new MemoryConflict(
        `Expected version ${entry.version} for ${entry.id}`,
      );
    }
  }
  update(
    id: string,
    content: {
      text: string;
      title?: string;
      alwaysActive?: boolean;
      expectedVersion: number;
    },
  ): boolean {
    return this.transaction(() => {
      const current = this.read(id, 0, 2);
      if (!current) {
        return false;
      }
      this.checkVersion(current, content.expectedVersion);
      const next = entryOf({
        ...content,
        kind: current.kind,
        alwaysActive: content.alwaysActive ?? current.alwaysActive,
      });
      this.database
        .prepare(
          "UPDATE memory_entries SET title=?,text=?,saved_at=?,updated_at=?,version=?,always_active=?,text_units=? WHERE id=?",
        )
        .run(
          next.title ?? null,
          next.text,
          Date.now(),
          Date.now(),
          this.stats().revision + 1,
          next.alwaysActive ? 1 : 0,
          next.text.length,
          id,
        );
      this.indexOffsets(id, next.text);
      this.assertActiveBudget();
      return true;
    });
  }
  forget(id: string, operation?: string): boolean {
    return this.transaction(() => {
      if (operation) {
        const previous = this.database
          .prepare("SELECT result FROM memory_receipts WHERE operation=?")
          .get(`forget:${operation}`);
        if (previous) {
          return previous.result === "true";
        }
      }
      const removed =
        this.database.prepare("DELETE FROM memory_entries WHERE id=?").run(id)
          .changes > 0;
      if (operation) {
        this.database
          .prepare("INSERT INTO memory_receipts VALUES(?,?)")
          .run(`forget:${operation}`, String(removed));
      }
      return removed;
    });
  }
  list(query: MemoryQuery = {}): MemoryPage {
    return this.page(query);
  }
  search(text: string, query: MemoryQuery = {}): MemoryPage {
    if (text.length > 1000) {
      throw new Error("Search query is at most 1000 characters");
    }
    const terms = text.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 16) ?? [];
    if (!terms.length) {
      return { items: [], revision: this.stats().revision };
    }
    return this.page(query, terms.map((term) => `"${term}"`).join(" OR "));
  }
  private page(query: MemoryQuery, match?: string): MemoryPage {
    const limit = query.limit ?? 20;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Memory page limit is 1–100");
    }
    const revision = this.stats().revision;
    const identity = JSON.stringify([query.kind ?? null, match ?? null]);
    if (query.cursor && query.cursor.length > 4000) {
      throw new Error("Invalid cursor");
    }
    const cursor = query.cursor
      ? cursorSchema.parse(
          JSON.parse(Buffer.from(query.cursor, "base64url").toString()),
        )
      : undefined;
    if (query.cursor && query.cursor.length > 4000) {
      throw new Error("Invalid cursor");
    }
    if (cursor && (cursor.revision !== revision || cursor.query !== identity)) {
      throw new MemoryConflict(
        "Memory changed or query differs; restart pagination",
      );
    }
    const where: string[] = [];
    const args: SQLInputValue[] = [];
    if (match) {
      where.push("memory_fts MATCH ?");
      args.push(match);
    }
    if (query.kind) {
      where.push("e.kind=?");
      args.push(query.kind);
    }
    if (cursor) {
      where.push(match ? "(rank > ? OR (rank = ? AND e.id > ?))" : "e.id > ?");
      args.push(
        ...(match ? [cursor.rank, cursor.rank, cursor.key] : [cursor.key]),
      );
    }
    // substr prevents materializing all large bodies in a result page. Ranking is stable only within revision.
    const rows = this.database
      .prepare(
        `SELECT e.id,e.kind,e.title,substr(e.text,1,200) AS text,e.saved_at,e.created_at,e.updated_at,e.version,e.always_active,${match ? "rank" : "0 AS rank"} FROM memory_entries e ${match ? "JOIN memory_fts ON memory_fts.rowid=e.rowid" : ""} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${match ? "rank," : ""}e.id LIMIT ?`,
      )
      .all(...args, limit + 1);
    const items: MemorySummary[] = rows.slice(0, limit).map((row) => {
      const { text, ...entry } = record(row);
      return { ...entry, excerpt: text };
    });
    const last = rows[Math.min(rows.length, limit) - 1];
    return {
      items,
      revision,
      ...(rows.length > limit && last
        ? {
            nextCursor: Buffer.from(
              JSON.stringify({
                revision,
                query: identity,
                key: last.id,
                rank: last.rank,
              }),
            ).toString("base64url"),
          }
        : {}),
    };
  }
  prompt(query?: string): string {
    const active = this.database
      .prepare("SELECT * FROM memory_entries WHERE always_active=1 ORDER BY id")
      .all()
      .map(record);
    const relevant = query ? this.search(query, { limit: 10 }).items : [];
    let size = 0;
    return memoryPrompt(
      active,
      this.stats(),
      relevant.filter((entry) => {
        size +=
          entry.excerpt.length +
          (entry.title?.length ?? 0) +
          entry.id.length +
          80;
        return size <= LIMITS.relevant;
      }),
    );
  }
}
