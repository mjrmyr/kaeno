import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { Watchdog, WatchdogStore } from "./index.ts";

describe("independent watchdog", () => {
  it("coalesces outage scans, retries a stable notification and survives reopen", async () => {
    const directory = mkdtempSync(join(tmpdir(), "watchdog-"));
    const path = join(directory, "watchdog.sqlite");
    let db = new DatabaseSync(path);
    let store = new WatchdogStore(db);
    let now = 1000;
    const keys: string[] = [];
    const options = {
      read: async () => {
        throw new Error("main down");
      },
      notify: async (_incident: unknown, key: string) => {
        keys.push(key);
        if (keys.length === 1) {
          throw new Error("response lost");
        }
      },
      now: () => now,
    };
    try {
      const first = new Watchdog({ ...options, store });
      await first.scan();
      expect(keys).toHaveLength(0);
      await first.scan();
      expect(store.list()[0].failures).toBe(1);
      db.close();
      db = new DatabaseSync(path);
      store = new WatchdogStore(db);
      now += 2001;
      const second = new Watchdog({ ...options, store });
      await second.scan();
      await second.scan();
      expect(keys).toEqual(["main-unreachable:1000", "main-unreachable:1000"]);
      expect(store.list()).toHaveLength(1);
      expect(store.list()[0].notification).toBe("delivered");
    } finally {
      db.close();
      rmSync(directory, { recursive: true });
    }
  });
  it("fences lease takeover, expiry, and resolution", () => {
    const db = new DatabaseSync(":memory:");
    try {
      const store = new WatchdogStore(db);
      store.observe("outage", 100);
      const old = store.claim("outage", 100, 10);
      expect(store.claim("outage", 101, 10)).toBeUndefined();
      const current = store.claim("outage", 111, 10);
      if (!old || !current) {
        throw new Error("Expected leases");
      }
      expect(store.finish("outage", old.generation, 112, true)).toBe(false);
      store.resolve("outage", 113);
      expect(store.finish("outage", current.generation, 114, true)).toBe(false);
      store.observe("outage", 115);
      expect(store.list()[0].firstSeen).toBe(115);
      expect(store.list()[0].generation).toBeGreaterThan(current.generation);
    } finally {
      db.close();
    }
  });
  it("opens notification circuit without repeated sends", async () => {
    const db = new DatabaseSync(":memory:");
    try {
      const store = new WatchdogStore(db);
      let now = 1;
      let attempts = 0;
      const watchdog = new Watchdog({
        store,
        read: async () => {
          throw new Error();
        },
        notify: async () => {
          attempts++;
          throw new Error();
        },
        now: () => now,
      });
      for (let scan = 0; scan < 20; scan++) {
        await watchdog.scan();
        now += 300_001;
      }
      expect(attempts).toBe(6);
      expect(store.list()[0].notification).toBe("circuit-open");
    } finally {
      db.close();
    }
  });
});

it("resumes bounded snapshot pages after reopen and does not starve notices behind historical incidents", async () => {
  const directory = mkdtempSync(join(tmpdir(), "watchdog-pages-"));
  const path = join(directory, "watchdog.sqlite");
  let db = new DatabaseSync(path);
  let store = new WatchdogStore(db);
  const cursors: number[] = [];
  const options = {
    now: () => 1000,
    read: async (cursor: number) => {
      cursors.push(cursor);
      return {
        version: 1,
        observedAt: 1000,
        watermark: 0,
        coverage: "journal-since-cutover",
        works: [],
        nextCursor: cursor < 200 ? cursor + 100 : null,
      };
    },
    notify: async () => {},
  };
  try {
    await new Watchdog({ ...options, store }).scan();
    db.close();
    db = new DatabaseSync(path);
    store = new WatchdogStore(db);
    const watchdog = new Watchdog({ ...options, store });
    await watchdog.scan();
    await watchdog.scan();
    await watchdog.scan();
    expect(cursors).toEqual([0, 100, 200, 0]);
    for (let index = 0; index < 101; index++) {
      store.observe(`a-old-${index}`, 1);
      store.resolve(`a-old-${index}`, 2);
    }
    store.observe("z-pending", 3);
    expect(
      store.pendingNotifications(1000).map((incident) => incident.key),
    ).toEqual(["z-pending"]);
    store.observe("progress:k1:1", 1);
    const receipt = store.claim("progress:k1:1", 2, 10);
    if (!receipt) {
      throw new Error("Expected incident lease");
    }
    store.finish(receipt.key, receipt.generation, 3, true);
    await new Watchdog({
      ...options,
      store,
      read: async () => ({
        version: 1,
        observedAt: 1000,
        watermark: 0,
        coverage: "journal-since-cutover",
        works: [
          {
            ticket: "k1",
            assignment: 2,
            executionRevision: 4,
            activeRun: null,
            status: "running",
            updatedAt: 1000,
            lastReportAt: null,
            waitingOn: "unknown",
          },
        ],
        nextCursor: null,
      }),
    }).scan();
    expect(
      store.list(200).find((incident) => incident.key === "progress:k1:1")
        ?.resolvedAt,
    ).toBe(1000);
  } finally {
    db.close();
    rmSync(directory, { recursive: true });
  }
}, 10000);
