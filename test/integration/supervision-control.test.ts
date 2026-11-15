import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  defineExtension,
  defineTask,
  Harness,
  InboxDoc,
  LiveDoc,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  Engine,
  TicketDoc,
  RouterDoc,
  appendHistory,
  TriggerDoc,
} from "../../src/core/router/index.ts";
import {
  AdmissionDoc,
  type RuleInput,
} from "../../src/core/admission/index.ts";
import { WorkScope } from "../../src/core/work/index.ts";
import { defineDelivery } from "../../src/core/outbox/index.ts";

const Hold = defineTask<null, { phase: "hold" }, null>({
  name: "supervision.hold",
  version: 1,
  initial: () => ({ phase: "hold" }),
  phases: {
    hold: async (_task, runtime, ctx) => {
      await runtime.sleep(Date.now() + 60_000, ctx);
    },
  },
  abort: async (_task, runtime, ctx) => {
    await runtime.commit(
      () => ({ status: "terminal", outcome: { status: "aborted" } }),
      ctx,
    );
  },
});
it("admits one live-run nudge atomically, rejects races and returns original receipts after reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "supervision-control-"));
  const delivery = defineDelivery(() => ({
    send: async () => {},
    typing: async () => {},
  }));
  async function open() {
    const registry = createRegistry();
    registry.install(
      defineExtension({ name: "supervision-test", tasks: [Hold, delivery] }),
    );
    const harness = await Harness.open(
      await openNodeSqliteStorage(join(directory, "main.sqlite")),
      { registry, models: createModels() },
      context,
    );
    const engine = new Engine({
      harness: () => harness,
      channel: () => undefined,
      notifier: () => ({ send: async () => {}, typing: async () => {} }),
      delivery,
      work: {
        launch: async () => {
          throw new Error("must not launch");
        },
        isNoSlot: () => false,
      },
    });
    return { harness, engine };
  }
  let current = await open();
  try {
    const target = await current.harness.commit(async (tx) => {
      const conversation = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const work = await tx.createTask(Hold, null, {
        conversationId: conversation.id,
        ownership: { kind: "conversation" },
      });
      const run = await tx.createTask(Hold, null, {
        conversationId: conversation.id,
        ownership: { kind: "conversation" },
      });
      (await tx.doc(LiveDoc, conversation.id)).run = {
        taskId: run,
        inputs: [],
      };
      (await tx.doc(RouterDoc)).open.push("k1");
      await tx.doc(TicketDoc, "k1", {
        id: "k1",
        title: "test",
        agent: "worker",
        createdAt: 1,
        updatedAt: 1,
        origin: "test",
        conversation: conversation.id,
        ownThread: null,
        followed: [],
        replyThread: "test:1",
        status: "running",
        executionRevision: 7,
        assignments: [{ number: 1, workId: work, startedAt: 1 }],
        pending: [],
        reports: [],
        systemWakes: 0,
      });
      return { conversation: conversation.id, run, work };
    }, context);
    await current.harness.commit(
      (tx) =>
        appendHistory(tx, {
          kind: "ticket-report",
          ticket: "k1",
          key: "claim",
          workId: target.work,
          report: {
            state: "progress",
            summary: "Trying build, token=supersecret. No verified tests yet.",
            at: 1,
          },
        }),
      context,
    );
    const journalEvidence = await current.engine.supervisionEvidence(
      "k1",
      context,
    );
    expect(journalEvidence).toMatchObject({
      goal: "", // No original trigger in this metadata-only fixture: goal remains unknown.
      assignment: 1,
      activeRun: target.run,
      evidence: [{ ref: "journal:1", kind: "claim" }],
    });
    expect(JSON.stringify(journalEvidence)).not.toContain("supersecret");
    expect(JSON.stringify(journalEvidence)).toContain(
      "Unverified worker report",
    );
    const approved: RuleInput = {
      scope: {
        sources: ["github"],
        kinds: ["issue"],
        resources: [{ namespace: "github.repository", id: "1" }],
        allowNone: false,
      },
      instructions: "x".repeat(1001),
      agent: "kaeno:worker",
      effects: { publishProposal: false, notify: "silent-unless-useful" },
      budget: {
        maxConcurrent: 1,
        maxRunsPerHour: 1,
        maxRuntimeMs: 10000,
        maxEventAgeMs: 10000,
      },
    };
    await current.harness.commit(async (tx) => {
      const admission = await tx.doc(AdmissionDoc);
      admission.revisions.push({ ...approved, id: "coverage", revision: 1 });
      admission.mandates.coverage = {
        kind: "standing-rule",
        mandate: "coverage",
        rule: "coverage",
        revision: 1,
        resources: approved.scope.resources,
        agent: approved.agent,
        effects: approved.effects,
        deadline: Date.now() + 10000,
        tools: [],
        ticket: "k1",
        trigger: "test",
        createdAt: Date.now(),
      };
      (await tx.doc(TicketDoc, "k1", null)).mandate = "coverage";
      await tx.doc(TriggerDoc, "test", {
        id: "test",
        key: "test",
        source: "github",
        threads: [],
        actor: "reporter",
        authority: "system",
        content: "event",
        mode: "candidate",
        at: Date.now(),
      });
    }, context);
    expect(
      await current.engine.supervisionEvidence("k1", context),
    ).toMatchObject({ coverage: { truncated: true, goalTruncated: true } });
    // Reseed this metadata-only fixture to independently exercise event pre-slicing.
    await current.harness.commit(async (tx) => {
      (await tx.doc(AdmissionDoc)).revisions[0].instructions = "Short rule";
      (await tx.doc(TriggerDoc, "test", null)).content = "e".repeat(801);
    }, context);
    expect(
      await current.engine.supervisionEvidence("k1", context),
    ).toMatchObject({ coverage: { truncated: true, goalTruncated: true } });
    await current.harness.commit(async (tx) => {
      delete (await tx.doc(TicketDoc, "k1", null)).mandate;
    }, context);
    const request = {
      operationId: "incident:1:nudge",
      incident: "incident:1",
      ticket: "k1",
      assignment: 1,
      expectedRevision: 7,
      expectedRun: target.run,
    };
    expect(
      (
        await current.engine.supervisionNudge(
          {
            ...request,
            operationId: "wrong-run",
            expectedRun: target.run + 100,
          },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(
      (
        await current.engine.supervisionNudge(
          { ...request, operationId: "wrong-assignment", assignment: 2 },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    const receipts = await Promise.all([
      current.engine.supervisionNudge(request, true, context),
      current.engine.supervisionNudge(request, true, context),
    ]);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(receipts[0].status).toBe("accepted");
    expect(
      (await current.harness.snapshot(InboxDoc, target.conversation, context))
        ?.items,
    ).toHaveLength(1);
    expect(
      (
        await current.engine.supervisionNudge(
          { ...request, operationId: "old-revision" },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    let cancellations = 0;
    async function cancel(
      _tx: import("@earendil-works/pi-durable").Tx,
      target: { workId: number; jobId: string },
    ) {
      expect(target.jobId).toBe("managed:42");
      cancellations++;
      return { kind: "stopping" as const };
    }
    const jobRequest = {
      ...request,
      operationId: "stop-job:1",
      expectedRevision: 8,
      jobId: "managed:42",
    };
    expect(
      (
        await current.engine.supervisionStopJob(
          {
            ...jobRequest,
            operationId: "wrong-job-run",
            expectedRun: target.run + 100,
          },
          cancel,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(cancellations).toBe(0);
    const jobReceipts = await Promise.all([
      current.engine.supervisionStopJob(jobRequest, cancel, context),
      current.engine.supervisionStopJob(jobRequest, cancel, context),
    ]);
    expect(jobReceipts[0]).toEqual(jobReceipts[1]);
    expect(jobReceipts[0]).toMatchObject({
      status: "accepted",
      jobOutcome: "stopping",
    });
    expect(cancellations).toBe(1);
    expect(
      (
        await current.engine.supervisionStopJob(
          { ...jobRequest, operationId: "old-job-target" },
          cancel,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(cancellations).toBe(1);
    // Owner stop wins over any later assessment, even if run cleanup is still pending.
    await current.harness.commit(
      (tx) => current.engine.stopTicket(tx, "k1", "owner", "stop"),
      context,
    );
    expect(
      (
        await current.engine.supervisionNudge(
          { ...request, operationId: "after-stop", expectedRevision: 9 },
          true,
          context,
        )
      ).status,
    ).toBe("stale");
    expect(
      (await current.harness.snapshot(InboxDoc, target.conversation, context))
        ?.items,
    ).toHaveLength(0);
    await current.harness.close(context);
    current = await open();
    expect(
      await current.engine.supervisionNudge(request, false, context),
    ).toEqual(receipts[0]);
    expect(
      await current.engine.supervisionStopJob(jobRequest, undefined, context),
    ).toEqual(jobReceipts[0]);
    expect(
      (
        await current.engine.supervisionNudge(
          { ...request, operationId: "disabled" },
          false,
          context,
        )
      ).status,
    ).toBe("not-authorized");
  } finally {
    await current.harness.close(context);
    await rm(directory, { recursive: true, force: true });
  }
});

it("supervision counts only the current unresolved owner question, not an old waiting report", async () => {
  const registry = createRegistry();
  const delivery = defineDelivery(() => ({
    send: async () => {},
    typing: async () => {},
  }));
  registry.install(
    defineExtension({ name: "wait-test", tasks: [Hold, delivery] }),
  );
  const harness = await Harness.open(
    new MemoryStorage(),
    { registry, models: createModels() },
    context,
  );
  const engine = new Engine({
    harness: () => harness,
    channel: () => undefined,
    notifier: () => ({ send: async () => {}, typing: async () => {} }),
    delivery,
    work: {
      launch: async () => {
        throw new Error("must not launch");
      },
      isNoSlot: () => false,
    },
  });
  registry.install(
    defineExtension({ name: "wait-dispatch", tasks: [engine.dispatchTask] }),
  );
  try {
    const conversation = await harness.commit(async (tx) => {
      const conversation = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });
      const work = await tx.createTask(Hold, null, {
        conversationId: conversation.id,
        ownership: { kind: "conversation" },
      });
      const router = await tx.doc(RouterDoc);
      router.open.push("k1");
      router.conversation = conversation.id;
      await tx.doc(TicketDoc, "k1", {
        id: "k1",
        title: "wait",
        agent: "worker",
        createdAt: 1,
        updatedAt: 20,
        origin: "missing",
        conversation: conversation.id,
        ownThread: null,
        followed: [],
        replyThread: "test:1",
        status: "running",
        assignments: [{ number: 1, workId: work, startedAt: 10 }],
        pending: [],
        reports: [{ state: "waiting", summary: "Which option?", at: 20 }],
        systemWakes: 0,
      });
      const scope = await tx.doc(WorkScope, conversation.id);
      scope.workId = work;
      scope.question = {
        workId: work,
        id: work,
        text: "Which option?",
        askedAt: 20,
        answered: false,
      };
      return conversation.id;
    }, context);
    async function waiting(expected: "owner" | "unknown") {
      expect(
        (await engine.supervisionSnapshot(0, 10, context)).works[0]?.waitingOn,
      ).toBe(expected);
      expect((await engine.supervisionEvidence("k1", context))?.waitingOn).toBe(
        expected,
      );
    }
    await waiting("owner");
    // Legacy question records without exact Assignment provenance remain unknown.
    await harness.commit(async (tx) => {
      const question = (await tx.doc(WorkScope, conversation)).question;
      if (!question) {
        throw new Error("Expected question");
      }
      Reflect.deleteProperty(question, "workId");
    }, context);
    await waiting("unknown");
    await harness.commit(async (tx) => {
      const scope = await tx.doc(WorkScope, conversation);
      if (!scope.question || scope.workId === null) {
        throw new Error("Expected current work/question");
      }
      scope.question.workId = scope.workId;
    }, context);
    await waiting("owner");
    // Real input admission marks a question answered, even while the same Assignment remains current.
    await harness.commit(
      (tx) => engine.messageTicket(tx, "k1", "Use option A", "owner-answer"),
      context,
    );
    await waiting("unknown");
    // Replacement is busy but has not reported yet: the old report must not suppress assessment.
    await harness.commit(async (tx) => {
      const ticket = await tx.doc(TicketDoc, "k1", null);
      ticket.assignments[0].endedAt = 20;
      const work = await tx.createTask(Hold, null, {
        conversationId: conversation,
        ownership: { kind: "conversation" },
      });
      ticket.assignments.push({ number: 2, workId: work, startedAt: 20 });
      (await tx.doc(WorkScope, conversation)).workId = work;
    }, context);
    await waiting("unknown");
    // Equal timestamps are not identity: the retained unanswered question/report
    // coincide with replacement start, but still belong to the old Assignment.
    await harness.commit(async (tx) => {
      const scope = await tx.doc(WorkScope, conversation);
      if (!scope.question) {
        throw new Error("Expected retained question");
      }
      scope.question.answered = false;
    }, context);
    await waiting("unknown");
    await harness.commit(async (tx) => {
      const ticket = await tx.doc(TicketDoc, "k1", null);
      ticket.reports.push({
        state: "waiting",
        summary: "Confirm next step?",
        at: 50,
      });
      (await tx.doc(WorkScope, conversation)).question = {
        workId: ticket.assignments[1].workId,
        id: ticket.assignments[1].workId,
        text: "Confirm next step?",
        askedAt: 49,
        answered: false,
      };
    }, context);
    await waiting("owner");
  } finally {
    await harness.close(context);
  }
});
