import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { MemoryStore } from "../../src/extensions/memory/index.ts";

it("stores more than 10000 memories and 30 preferences, bounds prompts and pages, invalidates stale cursors", () => {
  const db = new DatabaseSync(":memory:");
  const store = new MemoryStore(db);
  for (let index = 0; index < 10050; index++) {
    store.save({
      id: `m${index}`,
      kind: index < 40 ? "preference" : "memory",
      ...(index < 40 ? {} : { title: `Orion ${index}` }),
      text: `project constellation ${index}`,
      savedAt: index,
    });
  }
  expect(store.stats().total).toBe(10050);
  const first = store.search("constellation", { limit: 100 });
  expect(first.items).toHaveLength(100);
  expect(first.nextCursor).toBeTruthy();
  const second = store.search("constellation", {
    limit: 100,
    cursor: first.nextCursor,
  });
  expect(
    new Set([...first.items, ...second.items].map((entry) => entry.id)).size,
  ).toBe(200);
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
