import { expect, it } from "vitest";
import { entryOf, windowOf, LIMITS } from "./memory.ts";
it("validates transport content, not entry quotas", () => {
  expect(entryOf({ kind: "preference", text: "  Be  concise \n" }).text).toBe(
    "Be concise",
  );
  expect(
    entryOf({ kind: "memory", title: "Large", text: "x".repeat(10000) }).text,
  ).toHaveLength(10000);
  expect(() =>
    entryOf({ kind: "preference", title: "bad", text: "x" }),
  ).toThrow();
  expect(() => entryOf({ kind: "memory", text: "x" })).toThrow();
  expect(() =>
    entryOf({ kind: "memory", title: "x", text: "x".repeat(LIMITS.text + 1) }),
  ).toThrow();
});
it("uses version-consistent UTF-16 windows without splitting pairs", () => {
  const entry = {
    id: "m1",
    kind: "memory" as const,
    title: "x",
    text: "a😀b",
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    savedAt: 1,
    alwaysActive: false,
  };
  expect(windowOf(entry, 0, 2)).toMatchObject({ text: "a", nextOffset: 1 });
  expect(windowOf(entry, 1, 2, 1)).toMatchObject({ text: "😀", nextOffset: 3 });
  expect(() => windowOf(entry, 2, 2, 1)).toThrow("surrogate");
  expect(() => windowOf(entry, 1, 2)).toThrow("version");
  expect(() => windowOf(entry, 1, 2, 2)).toThrow("version");
});
