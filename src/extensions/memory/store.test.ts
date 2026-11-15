import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MemoryStore } from "./store.ts";

it("migrates existing IDs, timestamps, preferences and save receipts transactionally", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE memory_entries(id TEXT PRIMARY KEY,kind TEXT NOT NULL,title TEXT,text TEXT NOT NULL,saved_at INTEGER NOT NULL) STRICT; INSERT INTO memory_entries VALUES('m7','preference',NULL,'Be brief',42)",
  );
  const store = new MemoryStore(db);
  expect(store.get("m7")).toMatchObject({
    createdAt: 42,
    updatedAt: 42,
    version: 1,
    alwaysActive: true,
  });
  store.forget("m7");
  store.save({
    id: "m7",
    kind: "preference",
    text: "Must not resurrect",
    savedAt: 55,
  });
  expect(store.get("m7")).toBeUndefined();
  db.close();
});
it("persists targeted saves, edits, search and content-free receipts across reopen; erases real FTS files", () => {
  const root = mkdtempSync(join(tmpdir(), "memory-"));
  const file = join(root, "kaeno.sqlite");
  const secret = "forgottenuniquesentinelqqzz";
  try {
    let db = new DatabaseSync(file);
    let store = new MemoryStore(db);
    store.save({
      id: "m1",
      kind: "memory",
      title: "Orion",
      text: secret,
      savedAt: 1,
    });
    expect(store.search(secret).items.map((e) => e.id)).toEqual(["m1"]);
    const version = store.get("m1")!.version;
    expect(() =>
      store.update("m1", {
        title: "Orion",
        text: "wrong",
        expectedVersion: version + 1,
      }),
    ).toThrow("version");
    db.close();
    db = new DatabaseSync(file);
    store = new MemoryStore(db);
    expect(store.search("Orion").items).toHaveLength(1);
    expect(store.forget("m1", "delete1")).toBe(true);
    expect(store.forget("m1", "delete1")).toBe(true);
    store.save({
      id: "m1",
      kind: "memory",
      title: "Orion",
      text: secret,
      savedAt: 1,
    });
    expect(store.get("m1")).toBeUndefined();
    expect(store.search(secret).items).toEqual([]);
    db.close();
    for (const name of readdirSync(root))
      expect(readFileSync(join(root, name)).includes(Buffer.from(secret))).toBe(
        false,
      );
    db = new DatabaseSync(file);
    store = new MemoryStore(db);
    expect(store.search(secret).items).toEqual([]);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("stores more than 10000 memories and 30 preferences, bounds prompts and pages, invalidates stale cursors", () => {
  const db = new DatabaseSync(":memory:");
  const store = new MemoryStore(db);
  for (let i = 0; i < 10050; i++)
    store.save({
      id: `m${i}`,
      kind: i < 40 ? "preference" : "memory",
      ...(i < 40 ? {} : { title: `Orion ${i}` }),
      text: `project constellation ${i}`,
      savedAt: i,
    });
  expect(store.stats().total).toBe(10050);
  const first = store.search("constellation", { limit: 100 });
  expect(first.items).toHaveLength(100);
  expect(first.nextCursor).toBeTruthy();
  const second = store.search("constellation", {
    limit: 100,
    cursor: first.nextCursor,
  });
  expect(new Set([...first.items, ...second.items].map((e) => e.id)).size).toBe(
    200,
  );
  expect(store.list({ kind: "preference", limit: 100 }).items).toHaveLength(40);
  expect(store.prompt()).not.toContain("Orion");
  expect(store.prompt("constellation").length).toBeLessThan(7000);
  expect(store.search('" OR * NOT ( NEAR : -').items).toBeDefined();
  expect(store.search('😀"*()').items).toEqual([]);
  store.forget("m0");
  expect(() =>
    store.search("constellation", { cursor: first.nextCursor }),
  ).toThrow("restart pagination");
  db.close();
});
it("enforces explicit activation budget atomically", () => {
  const db = new DatabaseSync(":memory:");
  const store = new MemoryStore(db);
  store.save({
    id: "m1",
    kind: "preference",
    text: "x".repeat(13000),
    savedAt: 1,
  });
  const entry = store.get("m1")!;
  expect(entry.alwaysActive).toBe(false);
  expect(() =>
    store.update("m1", {
      text: entry.text,
      alwaysActive: true,
      expectedVersion: entry.version,
    }),
  ).toThrow("budget");
  expect(store.get("m1")!.alwaysActive).toBe(false);
  db.close();
});
