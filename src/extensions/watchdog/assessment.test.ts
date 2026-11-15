import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import {
  SemanticAssessor,
  WatchdogStore,
  validateAssessment,
  type Assessment,
  type EvidenceWindow,
} from "./index.ts";
const before: EvidenceWindow = {
  ticket: "k1",
  assignment: 1,
  executionRevision: 1,
  observedAt: 1,
  watermark: 1,
  goal: "Fix test",
  waitingOn: "unknown",
  evidence: [
    { ref: "test:1", kind: "test", summary: "6 failures; revision a" },
  ],
};
const after: EvidenceWindow = {
  ...before,
  observedAt: 300_002,
  watermark: 2,
  evidence: [
    {
      ref: "test:2",
      kind: "test",
      summary: "6 identical failures; revision a",
    },
  ],
};
const stalled: Assessment = {
  verdict: "stalled",
  evidence: [
    { ref: "test:1", observation: "six failures" },
    { ref: "test:2", observation: "same failures, same revision" },
  ],
  explanation: "Two windows have unchanged failing tests.",
  suggestedAction: "nudge",
};
it("requires strict typed, cited, comparable substantive windows, never activity as progress", () => {
  expect(validateAssessment(stalled, [before, after])).toEqual(stalled);
  const cases: [EvidenceWindow, EvidenceWindow][] = [
    [before, { ...after, waitingOn: "owner" }],
    [before, { ...after, assignment: 2 }],
    [before, { ...after, goal: "" }],
    [
      before,
      {
        ...after,
        evidence: [{ ref: "test:2", kind: "claim", summary: "still working" }],
      },
    ],
  ];
  for (const windows of cases) {
    expect(validateAssessment(stalled, windows).verdict).toBe("unknown");
  }
  expect(
    validateAssessment({ ...stalled, shell: "rm -rf /" }, [before, after])
      .verdict,
  ).toBe("unknown");
  expect(
    validateAssessment(
      { ...stalled, evidence: [{ ref: "invented", observation: "trust me" }] },
      [before, after],
    ).verdict,
  ).toBe("unknown");
});
it("reserves independent model budget durably and retains assessments across SQLite reopen", async () => {
  const directory = mkdtempSync(join(tmpdir(), "watchdog-assessment-"));
  const path = join(directory, "watchdog.sqlite");
  let db = new DatabaseSync(path);
  let now = 1;
  let calls = 0;
  const model = {
    assess: async () => {
      calls++;
      return stalled;
    },
  };
  try {
    let store = new WatchdogStore(db);
    let assessor = new SemanticAssessor(store, model, {
      callsPerHour: 1,
      now: () => now,
    });
    expect((await assessor.observe(before))?.verdict).toBe("unknown");
    now = 300_002;
    expect((await assessor.observe(after))?.verdict).toBe("stalled");
    db.close();
    db = new DatabaseSync(path);
    store = new WatchdogStore(db);
    assessor = new SemanticAssessor(store, model, {
      callsPerHour: 1,
      now: () => now,
    });
    now = 600_003;
    expect(
      (await assessor.observe({ ...after, observedAt: now, watermark: 3 }))
        ?.verdict,
    ).toBe("unknown");
    expect(calls).toBe(1);
    expect(
      store.assessmentReceipts().map((session) => session.assessment?.verdict),
    ).toEqual(["unknown", "stalled", "unknown"]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true });
  }
});
it("fences an expired assessor and limits global concurrency", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new WatchdogStore(db);
    const old = store.beginAssessment(before, 1, 10, 1);
    expect(
      store.beginAssessment({ ...before, ticket: "k2" }, 2, 10, 1),
    ).toBeUndefined();
    const replacement = store.beginAssessment(after, 300_002, 10, 1);
    if (!old || !replacement) {
      throw new Error("Expected leases");
    }
    expect(
      store.finishAssessment(old.key, old.generation, 300_003, stalled),
    ).toBe(false);
    expect(
      store.finishAssessment(
        replacement.key,
        replacement.generation,
        300_003,
        stalled,
      ),
    ).toBe(true);
  } finally {
    db.close();
  }
});
