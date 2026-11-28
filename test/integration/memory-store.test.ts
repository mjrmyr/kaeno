import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MemoryStore } from "../../src/core/memory/index.ts";

it("records entry metadata and never resurrects a forgotten save", () => {
  const db = new DatabaseSync(":memory:");
  const store = new MemoryStore(db);
  store.save({ id: "m7", kind: "preference", text: "Be brief", savedAt: 42 });
  expect(store.get("m7")).toMatchObject({
    createdAt: 42,
    updatedAt: 42,
    version: 1,
    alwaysActive: false,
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
it("refuses WAL journaling", () => {
  const root = mkdtempSync(join(tmpdir(), "memory-wal-"));
  try {
    const db = new DatabaseSync(join(root, "kaeno.sqlite"));
    db.exec("PRAGMA journal_mode = WAL");
    expect(() => new MemoryStore(db)).toThrow("not WAL");
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
    expect(store.search(secret).items.map((entry) => entry.id)).toEqual(["m1"]);
    const version = store.get("m1")?.version ?? 0;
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
    for (const name of readdirSync(root)) {
      expect(readFileSync(join(root, name)).includes(Buffer.from(secret))).toBe(
        false,
      );
    }
    db = new DatabaseSync(file);
    store = new MemoryStore(db);
    expect(store.search(secret).items).toEqual([]);
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
  const entry = store.get("m1");
  if (!entry) {
    throw new Error("Missing saved memory");
  }
  expect(entry.alwaysActive).toBe(false);
  expect(() =>
    store.update("m1", {
      text: entry.text,
      alwaysActive: true,
      expectedVersion: entry.version,
    }),
  ).toThrow("budget");
  expect(store.get("m1")?.alwaysActive).toBe(false);
  db.close();
});
it("reads a large Unicode body in bounded exact version-pinned windows after reopening", () => {
  const root = mkdtempSync(join(tmpdir(), "memory-large-"));
  const file = join(root, "kaeno.sqlite");
  try {
    let db = new DatabaseSync(file);
    let store = new MemoryStore(db);
    const text = "a😀c𐐀d".repeat(50000);
    store.save({
      id: "m1",
      kind: "memory",
      title: "Unicode",
      text,
      savedAt: 1,
    });
    db.close();
    db = new DatabaseSync(file);
    store = new MemoryStore(db);
    let page = store.read("m1", 0, 7999);
    if (!page) {
      throw new Error("Missing memory page");
    }
    let result = page.text;
    const version = page.version;
    while (page.nextOffset !== undefined) {
      page = store.read("m1", page.nextOffset, 7999, version);
      if (!page) {
        throw new Error("Missing continuation");
      }
      expect(page.text.length).toBeLessThanOrEqual(7999);
      result += page.text;
    }
    expect(result).toBe(text);
    store.update("m1", {
      title: "Unicode",
      text: "changed",
      expectedVersion: version,
    });
    expect(() => store.read("m1", 100, 8000, version)).toThrow("version");
    expect(store.read("m1")).toMatchObject({ text: "changed", totalChars: 7 });
    db.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("retains overflowing new active preferences as inactive with explicit coverage", () => {
  const db = new DatabaseSync(":memory:");
  const store = new MemoryStore(db);
  store.save({
    id: "m1",
    kind: "preference",
    text: "x".repeat(13000),
    alwaysActive: true,
    savedAt: 1,
  });
  expect(store.read("m1")).toMatchObject({
    alwaysActive: false,
    totalChars: 13000,
  });
  expect(store.prompt()).not.toContain("xxx");
  db.close();
});
