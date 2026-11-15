import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import {
  SemanticAssessor,
  Watchdog,
  NudgeExecutor,
  WatchdogStore,
  validateAssessment,
  type Assessment,
  type EvidenceWindow,
} from "./index.ts";
const before: EvidenceWindow = {
  ticket: "k1",
  assignment: 1,
  executionRevision: 1,
  activeRun: 17,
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

it("persists a single fixed nudge intent before sending and reconciles response-loss receipt after reopen", async () => {
  const directory = mkdtempSync(join(tmpdir(), "watchdog-action-"));
  const path = join(directory, "watchdog.sqlite");
  let db = new DatabaseSync(path);
  let now = 1;
  const requests: string[] = [];
  async function send(request: { operationId: string }) {
    requests.push(request.operationId);
    if (requests.length === 1) {
      throw new Error("response lost after admission");
    }
    return {
      operationId: request.operationId,
      status: "accepted",
      at: 300_003,
      submission: 42,
    };
  }
  try {
    let store = new WatchdogStore(db);
    const assessor = new SemanticAssessor(
      store,
      { assess: async () => stalled },
      { callsPerHour: 2, allowNudge: true, now: () => now },
    );
    await assessor.observe(before);
    now = 300_002;
    await assessor.observe(after);
    expect(store.actions()).toHaveLength(1);
    await new NudgeExecutor(store, send, () => now).flush();
    expect(store.actions()[0].failures).toBe(1);
    db.close();
    db = new DatabaseSync(path);
    store = new WatchdogStore(db);
    now += 2001;
    await new NudgeExecutor(store, send, () => now).flush();
    expect(requests).toEqual(["progress:k1:1:nudge", "progress:k1:1:nudge"]);
    expect(store.actions()[0]).toMatchObject({
      status: "accepted",
      receipt: { submission: 42 },
    });
    await new NudgeExecutor(store, send, () => now).flush();
    expect(requests).toHaveLength(2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true });
  }
});
it("old assessment generations cannot admit a nudge after takeover; old action lease cannot finish", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const store = new WatchdogStore(db);
    const first = store.beginAssessment(before, 1, 10, 1);
    const replacement = store.beginAssessment(after, 300_002, 10, 1);
    if (!first || !replacement) {
      throw new Error("Expected sessions");
    }
    expect(
      store.finishAssessment(
        first.key,
        first.generation,
        300_003,
        stalled,
        true,
      ),
    ).toBe(false);
    expect(store.actions()).toHaveLength(0);
    expect(
      store.finishAssessment(
        replacement.key,
        replacement.generation,
        300_003,
        stalled,
        true,
      ),
    ).toBe(true);
    const old = store.claimNudge(300_004, 10);
    const current = store.claimNudge(300_015, 10);
    if (!old || !current) {
      throw new Error("Expected action leases");
    }
    expect(
      store.finishNudge(old.operationId, old.generation, 300_016, undefined),
    ).toBe(false);
    expect(
      store.finishNudge(
        current.operationId,
        current.generation,
        300_016,
        undefined,
      ),
    ).toBe(true);
  } finally {
    db.close();
  }
});

it("uses bounded journal claims for cited unknown diagnoses without promoting them to verified progress", async () => {
  const db = new DatabaseSync(":memory:");
  let now = 1;
  let calls = 0;
  try {
    const store = new WatchdogStore(db);
    const first = {
      ...before,
      evidence: [
        {
          ref: "journal:1",
          kind: "claim" as const,
          summary: "Unverified worker report: build is failing",
        },
      ],
    };
    const second = {
      ...after,
      evidence: [
        {
          ref: "journal:2",
          kind: "claim" as const,
          summary: "Unverified worker report: still investigating",
        },
      ],
    };
    const assessor = new SemanticAssessor(
      store,
      {
        assess: async () => {
          calls++;
          return {
            verdict: "unknown",
            evidence: [
              { ref: "journal:1", observation: "Build failure is claimed" },
              {
                ref: "journal:2",
                observation:
                  "Investigation is claimed but no test/artifact facts exist",
              },
            ],
            explanation:
              "Reports suggest an investigation; no verified progress facts support a stall diagnosis.",
            suggestedAction: "nudge",
          };
        },
      },
      { callsPerHour: 1, allowNudge: true, now: () => now },
    );
    await assessor.observe(first);
    now = 300_002;
    expect(await assessor.observe(second)).toMatchObject({
      verdict: "unknown",
      suggestedAction: "none",
    });
    expect(calls).toBe(1);
    expect(store.actions()).toHaveLength(0);
    expect(
      store.assessmentReceipts().at(-1)?.assessment?.evidence,
    ).toHaveLength(2);
  } finally {
    db.close();
  }
});

it("coalesces cited semantic incidents in the independent sink and resolves on a later verified window", async () => {
  const db = new DatabaseSync(":memory:");
  let now = 1;
  let window = before;
  const notices: string[] = [];
  try {
    const store = new WatchdogStore(db);
    const assessor = new SemanticAssessor(
      store,
      {
        assess: async () =>
          now < 600_000
            ? stalled
            : {
                ...stalled,
                verdict: "healthy",
                suggestedAction: "none",
                evidence: [
                  { ref: "test:2", observation: "Previous failures" },
                  {
                    ref: "test:3",
                    observation: "All tests pass on revision b",
                  },
                ],
              },
      },
      { callsPerHour: 2, now: () => now },
    );
    const watchdog = new Watchdog({
      store,
      assessor,
      now: () => now,
      read: async () => ({
        version: 1,
        observedAt: now,
        watermark: window.watermark,
        coverage: "journal-since-cutover",
        nextCursor: null,
        works: [
          {
            ticket: "k1",
            assignment: 1,
            executionRevision: window.executionRevision,
            activeRun: window.activeRun,
            status: "running",
            updatedAt: now,
            lastReportAt: null,
            waitingOn: "unknown",
          },
        ],
      }),
      readEvidence: async () => window,
      notify: async (_incident, key) => {
        notices.push(key);
      },
    });
    await watchdog.scan();
    now = 300_002;
    window = after;
    await watchdog.scan();
    expect(notices).toEqual(["progress:k1:1:300002"]);
    await watchdog.scan();
    expect(notices).toHaveLength(1);
    now = 600_003;
    window = {
      ...after,
      observedAt: now,
      watermark: 3,
      evidence: [
        {
          ref: "test:3",
          kind: "test",
          summary: "All tests pass on revision b",
        },
      ],
    };
    await watchdog.scan();
    expect(
      store.list().find((incident) => incident.key === "progress:k1:1")
        ?.resolvedAt,
    ).toBe(now);
    expect(store.actions()).toHaveLength(0);
  } finally {
    db.close();
  }
});
