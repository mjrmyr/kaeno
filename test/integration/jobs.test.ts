import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  parseConversationId,
} from "../../src/core/application/index.ts";
import {
  EnvironmentServer,
  RemoteExecutionEnv,
} from "../../src/extensions/execution/index.ts";
import {
  COMMAND_TOOLS,
  WorkJobs,
  jobsExtension,
} from "../../src/extensions/jobs/index.ts";
import {
  assignment,
  isRouterRequest,
  receive,
  ROUTER_ASSISTANT_TOOLS,
  startTicket,
  until,
} from "../mocks/router.ts";

function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("Expected test value");
  }
  return value;
}
function countingStorage() {
  const storage = new MemoryStorage();
  const ledgers = new Set<number>();
  let ledgerWrites = 0;
  const commit = storage.commit.bind(storage);
  storage.commit = async (writes, context) => {
    for (const write of writes) {
      if (
        write.type === "document.create" &&
        write.record.kind === "kaeno.work-jobs"
      ) {
        ledgers.add(write.record.id);
      }
      if (write.type === "document.change" && ledgers.has(write.id)) {
        ledgerWrites++;
      }
    }
    return commit(writes, context);
  };
  return {
    storage,
    get ledgerWrites() {
      return ledgerWrites;
    },
  };
}
async function sandbox(
  options: {
    start?: (observer: boolean) => Promise<void>;
    stop?: () => Promise<void>;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "kaeno-jobs-"));
  let lost = false;
  let envd = new EnvironmentServer(
    "jobs-test-token",
    (cwd) => new NodeExecutionEnv({ cwd }),
    root,
  );
  await new Promise<void>((resolve) =>
    envd.server.listen(0, "127.0.0.1", resolve),
  );
  const address = envd.server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP address");
  }
  const url = `http://127.0.0.1:${address.port}`;
  return {
    root,
    get envd() {
      return envd;
    },
    async restart() {
      await envd.managedCommands.close();
      await new Promise<void>((resolve, reject) =>
        envd.server.close((error) => (error ? reject(error) : resolve())),
      );
      envd = new EnvironmentServer(
        "jobs-test-token",
        (cwd) => new NodeExecutionEnv({ cwd }),
        root,
      );
      await new Promise<void>((resolve) =>
        envd.server.listen(address.port, "127.0.0.1", resolve),
      );
    },
    remote: () =>
      new RemoteExecutionEnv(
        url,
        "jobs-test-token",
        "test",
        root,
        async (input, init) => {
          if (String(init?.body).includes('"method":"start"')) {
            await options.start?.(
              new Error().stack?.includes(".observe ") ?? false,
            );
          }
          if (String(init?.body).includes('"method":"stop"')) {
            await options.stop?.();
          }
          return fetch(input, init);
        },
      ),
    async lose() {
      lost = true;
      await envd.managedCommands.close();
      envd.server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        envd.server.close((error) => (error ? reject(error) : resolve())),
      );
    },
    async close() {
      if (!lost) {
        await envd.managedCommands.close();
        await new Promise<void>((resolve, reject) =>
          envd.server.close((error) => (error ? reject(error) : resolve())),
        );
      }
      await rm(root, { recursive: true, force: true });
    },
  };
}
async function host(
  box: Awaited<ReturnType<typeof sandbox>>,
  options: {
    storage?: Storage;
    command: string;
    onCompletion?: () => Promise<void>;
    failCompletion?: boolean;
    unreachableAfterMs?: number;
    localEnvironment?: boolean;
  },
) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const jobs = jobsExtension({
    unreachableAfterMs: options.unreachableAfterMs,
  });
  let started = false;
  let stopped = false;
  let turns = 0;
  let completionTurns = 0;
  let foreignAttempted = false;
  let foreignDenied = false;
  let knownJob: string | undefined;
  let startResult: string | undefined;
  let completion: string | undefined;
  faux.setResponses(
    Array.from({ length: 150 }, () => async (request) => {
      if (isRouterRequest(request)) {
        return answer("ROUTER ACK");
      }
      turns++;
      for (const message of request.messages) {
        if (
          message.role !== "toolResult" ||
          message.toolName !== "command_start"
        ) {
          continue;
        }
        for (const block of message.content) {
          if (block.type !== "text") {
            continue;
          }
          startResult = block.text;
          try {
            const value: unknown = JSON.parse(block.text);
            if (
              value &&
              typeof value === "object" &&
              "job" in value &&
              typeof value.job === "string"
            ) {
              knownJob = value.job;
            }
          } catch {
            /* Other tool diagnostics need not be JSON. */
          }
        }
      }
      const job = knownJob;
      const text = JSON.stringify(request.messages);
      if (text.includes("Command does not belong to this live Assignment")) {
        foreignDenied = true;
      }
      if (text.includes("TRY FOREIGN STOP") && !foreignAttempted && job) {
        foreignAttempted = true;
        return answer([fauxToolCall("command_stop", { job })], {
          stopReason: "toolUse",
        });
      }
      if (text.includes("TRY FOREIGN STOP")) {
        return answer("Foreign command attempt checked");
      }
      if (!started && !job) {
        started = true;
        return answer(
          [
            fauxToolCall("command_start", {
              command: options.command,
              label: "regression",
              timeoutSeconds: 30,
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (text.includes("STOP REGRESSION NOW") && !stopped && job) {
        stopped = true;
        return answer([fauxToolCall("command_stop", { job })], {
          stopReason: "toolUse",
        });
      }
      if (text.includes("Managed command completion")) {
        completionTurns++;
        completion = JSON.stringify(request.messages.at(-1));
        await options.onCompletion?.();
        if (options.failCompletion) {
          return answer("", {
            stopReason: "error",
            errorMessage: "completion model unavailable",
          });
        }
        return answer("Fresh terminal result reviewed");
      }
      return answer("Premature final while command runs");
    }),
  );
  const model = { provider: "faux", modelId: "faux-1" };
  const suspend = vi.fn<() => Promise<void>>(async () => {});
  const ensure = vi.fn<() => Promise<void>>(async () => {});
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    storage: options.storage ?? new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    extensions: [jobs],
    work: {
      setup: { model, instructions: "WORKER", tools: [...COMMAND_TOOLS] },
      tools: [...COMMAND_TOOLS],
      activity: jobs.activity,
      environment: {
        identity: "test:jobs",
        cwd: box.root,
        ensure,
        release: async () => {},
        suspend,
        reconcile: async () => {},
        executionEnvironment: async () =>
          options.localEnvironment
            ? new NodeExecutionEnv({ cwd: box.root })
            : box.remote(),
      },
    },
  });
  return {
    core,
    jobs,
    suspend,
    ensure,
    get turns() {
      return turns;
    },
    get stopped() {
      return stopped;
    },
    get foreignDenied() {
      return foreignDenied;
    },
    get completionTurns() {
      return completionTurns;
    },
    get startResult() {
      return startResult;
    },
    get completion() {
      return completion;
    },
  };
}

it("real slow command releases the worker for owner steering and process-group stop; terminal input is consumed once", async () => {
  const box = await sandbox();
  const fixture = await host(box, {
    command: "printf started; sleep 10; printf unexpected > should-not-exist",
  });
  try {
    const began = Date.now();
    const ticket = await startTicket(fixture.core, {
      content: "Run regression",
      key: "jobs",
    });
    const work = await assignment(fixture.core, ticket);
    await until(
      () => fixture.turns >= 2,
      "start tool to return and worker to reason",
    );
    expect(Date.now() - began).toBeLessThan(3000);
    expect(fixture.suspend).not.toHaveBeenCalled();
    expect(
      (await fixture.core.harness.getTask(work, context))?.state.status,
    ).not.toBe("terminal");
    await receive(fixture.core, "STOP REGRESSION NOW", {
      thread: "test:ticket:jobs",
    });
    await until(
      () => fixture.stopped,
      "worker to process steering before command exit",
    );
    expect(Date.now() - began).toBeLessThan(8000);
    await fixture.core.harness.waitForTask(work, context);
    const ledger = required(
      await fixture.core.harness.snapshot(WorkJobs, String(work), context),
    ).jobs;
    expect(Object.values(ledger)).toHaveLength(1);
    const job = required(Object.values(ledger)[0]);
    expect(job.status.state).toBe("cancelled");
    expect(job.settled).toBe(true);
    const receipt = await fixture.core.harness.commit(
      (tx) =>
        tx.submissionByRequest(
          parseConversationId(job.identity.conversationId),
          `job:${job.identity.id}:terminal`,
        ),
      context,
    );
    expect(receipt).toMatchObject({ status: "done" });
    await expect(
      readFile(join(box.root, "should-not-exist"), "utf8"),
    ).rejects.toThrow();
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("a running command is observed without repeated starts or unchanged ledger writes", async () => {
  let observerStarts = 0;
  const box = await sandbox({
    start: async (observer) => {
      if (observer) {
        observerStarts++;
      }
    },
  });
  const counted = countingStorage();
  const fixture = await host(box, {
    command: "sleep 3",
    storage: counted.storage,
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run steady command",
      key: "steady",
    });
    const work = await assignment(fixture.core, ticket);
    async function job() {
      return required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      );
    }
    await until(() => fixture.turns >= 2, "start tool result");
    await until(
      async () => (await job()).status.state === "running",
      "command to run",
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const writes = counted.ledgerWrites;
    expect(writes).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect((await job()).status.state).toBe("running");
    expect(counted.ledgerWrites).toBe(writes);
    expect(observerStarts).toBeLessThanOrEqual(1);
    await fixture.core.harness.waitForTask(work, context);
    expect((await job()).status).toMatchObject({
      state: "exited",
      exitCode: 0,
    });
    expect(observerStarts).toBeLessThanOrEqual(1);
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("the observer reconciles an acceptance-uncertain tool start", async () => {
  let observerStarts = 0;
  const box = await sandbox({
    start: async (observer) => {
      if (!observer) {
        throw new TypeError("fetch failed");
      }
      observerStarts++;
    },
  });
  const fixture = await host(box, {
    command: "sleep 0.5; printf ran >> reconciled",
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run command",
      key: "uncertain-start",
    });
    const work = await assignment(fixture.core, ticket);
    const receipt = await fixture.core.harness.waitForTask(work, context);
    expect(JSON.parse(required(fixture.startResult))).toMatchObject({
      state: "acceptance_uncertain",
    });
    expect(JSON.stringify(receipt)).not.toContain("failed");
    expect(observerStarts).toBeGreaterThanOrEqual(1);
    const job = required(
      Object.values(
        required(
          await fixture.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.status).toMatchObject({ state: "exited", exitCode: 0 });
    expect(job.settled).toBe(true);
    expect(fixture.completionTurns).toBe(1);
    expect(await readFile(join(box.root, "reconciled"), "utf8")).toBe("ran");
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("a stop lost in transport is retried until the daemon records it", async () => {
  let stops = 0;
  const box = await sandbox({
    stop: async () => {
      stops++;
      if (stops === 1) {
        throw new TypeError("fetch failed");
      }
    },
  });
  const fixture = await host(box, {
    command: "sleep 10; printf unexpected > should-not-exist",
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run regression",
      key: "stop-retry",
    });
    const work = await assignment(fixture.core, ticket);
    await until(() => fixture.turns >= 2, "command to start");
    await receive(fixture.core, "STOP REGRESSION NOW", {
      thread: "test:ticket:stop-retry",
    });
    await fixture.core.harness.waitForTask(work, context);
    const job = required(
      Object.values(
        required(
          await fixture.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.status.state).toBe("cancelled");
    expect(job.settled).toBe(true);
    expect(stops).toBe(2);
    await expect(
      readFile(join(box.root, "should-not-exist"), "utf8"),
    ).rejects.toThrow();
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("completion enqueue and transcript placement do not release WORK before its model answer", async () => {
  const box = await sandbox();
  const gate = Promise.withResolvers<void>();
  let entered = false;
  const fixture = await host(box, {
    command: "sleep 0.2; exit 7",
    onCompletion: async () => {
      entered = true;
      await gate.promise;
    },
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run failing regression",
      key: "fence",
    });
    const work = await assignment(fixture.core, ticket);
    await until(() => entered, "completion model turn");
    expect(
      await fixture.core.harness.commit(
        (tx) => fixture.jobs.activity.pending(tx, work),
        context,
      ),
    ).toBe(true);
    expect(fixture.suspend).not.toHaveBeenCalled();
    gate.resolve();
    await fixture.core.harness.waitForTask(work, context);
    expect(
      await fixture.core.harness.commit(
        (tx) => fixture.jobs.activity.pending(tx, work),
        context,
      ),
    ).toBe(false);
    expect(
      required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      ).status,
    ).toMatchObject({ state: "exited", exitCode: 7 });
  } finally {
    gate.resolve();
    await fixture.core.close();
    await box.close();
  }
});

it("host reopen observes the accepted daemon job without executing its external witness twice", async () => {
  const box = await sandbox();
  const database = join(box.root, "host.sqlite");
  const command = "printf once >> witness; sleep 1.5; printf finished";
  const first = await host(box, {
    command,
    storage: await openNodeSqliteStorage(database),
  });
  let second: Awaited<ReturnType<typeof host>> | undefined;
  try {
    const ticket = await startTicket(first.core, {
      content: "Run durable command",
      key: "restart",
    });
    const work = await assignment(first.core, ticket);
    await until(
      async () =>
        (await readFile(join(box.root, "witness"), "utf8").catch(() => "")) ===
        "once",
      "accepted execution witness",
    );
    await first.core.close();
    second = await host(box, {
      command,
      storage: await openNodeSqliteStorage(database),
    });
    await second.core.harness.waitForTask(work, context);
    expect(await readFile(join(box.root, "witness"), "utf8")).toBe("once");
    const ledger = required(
      await second.core.harness.snapshot(WorkJobs, String(work), context),
    ).jobs;
    expect(Object.values(ledger)).toHaveLength(1);
    expect(required(Object.values(ledger)[0]).settled).toBe(true);
    const saved = required(Object.values(ledger)[0]);
    const receipt = await second.core.harness.commit(
      (tx) =>
        tx.submissionByRequest(
          parseConversationId(saved.identity.conversationId),
          `job:${saved.identity.id}:terminal`,
        ),
      context,
    );
    expect(receipt).toMatchObject({ status: "done" });
  } finally {
    await first.core.close();
    await second?.core.close();
    await box.close();
  }
}, 20_000);

it("an unanswered completion fails visibly rather than silently suspending the Assignment", async () => {
  const box = await sandbox();
  const fixture = await host(box, { command: "exit 0", failCompletion: true });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run command",
      key: "delivery-error",
    });
    const work = await assignment(fixture.core, ticket);
    const receipt = await fixture.core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("failed");
    expect(JSON.stringify(receipt)).toContain(
      "managed command completion unavailable",
    );
    const job = required(
      Object.values(
        required(
          await fixture.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.deliveryError).toBeTruthy();
    expect(job.settled).toBe(true);
  } finally {
    await fixture.core.close();
    await box.close();
  }
});

it("a different Assignment cannot inspect or stop an owned command by guessing its job ID", async () => {
  const box = await sandbox();
  const fixture = await host(box, { command: "sleep 10" });
  try {
    const original = await startTicket(fixture.core, {
      content: "Run long command",
      key: "owner",
    });
    const originalWork = await assignment(fixture.core, original);
    await until(() => fixture.turns >= 2, "original command admission");
    const intruder = await startTicket(fixture.core, {
      content: "TRY FOREIGN STOP",
      key: "intruder",
    });
    await fixture.core.harness.waitForTask(
      await assignment(fixture.core, intruder),
      context,
    );
    expect(fixture.foreignDenied).toBe(true);
    const job = required(
      Object.values(
        required(
          await fixture.core.harness.snapshot(
            WorkJobs,
            String(originalWork),
            context,
          ),
        ).jobs,
      )[0],
    );
    expect(job.stopRequested).toBe(false);
    expect(job.status.state).toBe("running");
    await fixture.core.harness.abortTask(originalWork, context);
    await fixture.core.harness.waitForTask(originalWork, context);
    const receipt = await fixture.core.harness.commit(
      (tx) =>
        tx.submissionByRequest(
          parseConversationId(job.identity.conversationId),
          `job:${job.identity.id}:terminal`,
        ),
      context,
    );
    expect(receipt).toBeUndefined();
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it.each([
  [
    "closed",
    async (box: Awaited<ReturnType<typeof sandbox>>) => {
      await box.envd.managedCommands.close();
    },
  ],
  [
    "full",
    async (box: Awaited<ReturnType<typeof sandbox>>) => {
      const { environmentIncarnation } =
        await box.envd.managedCommands.capabilities();
      for (let index = 0; index < 1024; index++) {
        await box.envd.managedCommands.stop({
          id: `filler${index}`,
          workId: 1,
          conversationId: 1,
          environmentIncarnation,
        });
      }
    },
  ],
])(
  "a %s runner refuses the start as rejected without failing the Assignment",
  async (_, refuse) => {
    let fixture: Awaited<ReturnType<typeof host>> | undefined;
    const box = await sandbox({
      start: async (observer) => {
        if (observer) {
          await until(
            () => fixture?.startResult !== undefined,
            "start tool result",
          );
        }
      },
    });
    await refuse(box);
    fixture = await host(box, { command: "printf ran > refused" });
    try {
      const ticket = await startTicket(fixture.core, {
        content: "Run command",
        key: "refused",
      });
      const work = await assignment(fixture.core, ticket);
      const receipt = await fixture.core.harness.waitForTask(work, context);
      expect(JSON.stringify(receipt)).not.toContain("failed");
      expect(JSON.parse(required(fixture.startResult))).toMatchObject({
        state: "rejected",
        reason: expect.stringMatching(/closed|capacity/),
      });
      const job = required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      );
      expect(job.status.state).toBe("cancelled");
      expect(job.settled).toBe(true);
      expect(fixture.completionTurns).toBe(0);
      expect(
        await fixture.core.harness.commit(
          (tx) =>
            tx.submissionByRequest(
              parseConversationId(job.identity.conversationId),
              `job:${job.identity.id}:terminal`,
            ),
          context,
        ),
      ).toBeUndefined();
      await expect(
        readFile(join(box.root, "refused"), "utf8"),
      ).rejects.toThrow();
    } finally {
      await fixture.core.close();
      await box.close();
    }
  },
  20_000,
);

it("an observer-side start refusal after an uncertain tool start reaches the worker as a completion", async () => {
  let fixture: Awaited<ReturnType<typeof host>> | undefined;
  const box = await sandbox({
    start: async (observer) => {
      if (!observer) {
        throw new TypeError("fetch failed");
      }
      await until(
        () => fixture?.startResult !== undefined,
        "start tool result",
      );
    },
  });
  await box.envd.managedCommands.close();
  fixture = await host(box, { command: "printf ran > refused" });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run command",
      key: "observer-refused",
    });
    const work = await assignment(fixture.core, ticket);
    const receipt = await fixture.core.harness.waitForTask(work, context);
    expect(JSON.parse(required(fixture.startResult))).toMatchObject({
      state: "acceptance_uncertain",
    });
    expect(JSON.stringify(receipt)).not.toContain("failed");
    expect(JSON.stringify(receipt)).toContain("Fresh terminal result reviewed");
    expect(JSON.stringify(receipt)).not.toContain(
      "Premature final while command runs",
    );
    const job = required(
      Object.values(
        required(
          await fixture.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.status).toMatchObject({
      state: "cancelled",
      reason: expect.stringMatching(/closed/),
    });
    expect(job.settled).toBe(true);
    expect(fixture.completionTurns).toBe(1);
    const completion = await fixture.core.harness.commit(
      (tx) =>
        tx.submissionByRequest(
          parseConversationId(job.identity.conversationId),
          `job:${job.identity.id}:terminal`,
        ),
      context,
    );
    expect(completion).toMatchObject({ status: "done" });
    expect(fixture.completion).toMatch(/cancelled.*closed/);
    await expect(readFile(join(box.root, "refused"), "utf8")).rejects.toThrow();
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("daemon incarnation loss fails the saved Assignment without replay or backend recreation", async () => {
  const box = await sandbox();
  const database = join(box.root, "lost-host.sqlite");
  const command = "printf once >> incarnation-witness; sleep 10";
  const first = await host(box, {
    command,
    storage: await openNodeSqliteStorage(database),
  });
  let reopened: Awaited<ReturnType<typeof host>> | undefined;
  try {
    const ticket = await startTicket(first.core, {
      content: "Run command",
      key: "incarnation",
    });
    const work = await assignment(first.core, ticket);
    await until(
      async () =>
        (await readFile(join(box.root, "incarnation-witness"), "utf8").catch(
          () => "",
        )) === "once",
      "first daemon acceptance",
    );
    await first.core.close();
    await box.restart();
    reopened = await host(box, {
      command,
      storage: await openNodeSqliteStorage(database),
    });
    const receipt = await reopened.core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("failed");
    expect(JSON.stringify(receipt)).toContain("uncertain");
    expect(await readFile(join(box.root, "incarnation-witness"), "utf8")).toBe(
      "once",
    );
    expect(reopened.ensure).not.toHaveBeenCalled();
    const job = required(
      Object.values(
        required(
          await reopened.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.status.state).toBe("uncertain");
    expect(job.settled).toBe(true);
  } finally {
    await first.core.close();
    await reopened?.core.close();
    await box.close();
  }
}, 20_000);

it("a vanished environment fails the Assignment instead of waiting forever", async () => {
  const box = await sandbox();
  const fixture = await host(box, {
    command: "sleep 10",
    unreachableAfterMs: 1000,
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run command",
      key: "vanished",
    });
    const work = await assignment(fixture.core, ticket);
    await until(() => fixture.turns >= 2, "command to start");
    await box.lose();
    const receipt = await fixture.core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("failed");
    expect(JSON.stringify(receipt)).toContain("Environment unreachable");
    await vi.waitFor(async () => {
      const job = required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      );
      expect(job.status.state).toBe("uncertain");
      expect(job.settled).toBe(true);
    });
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it("an observer that cannot reconcile records the job uncertain and fails the Assignment", async () => {
  const box = await sandbox();
  const database = join(box.root, "observer-host.sqlite");
  const first = await host(box, {
    command: "sleep 10",
    storage: await openNodeSqliteStorage(database),
  });
  let reopened: Awaited<ReturnType<typeof host>> | undefined;
  try {
    const ticket = await startTicket(first.core, {
      content: "Run command",
      key: "observer-failure",
    });
    const work = await assignment(first.core, ticket);
    await until(() => first.turns >= 2, "command to start");
    await first.core.close();
    reopened = await host(box, {
      command: "sleep 10",
      storage: await openNodeSqliteStorage(database),
      localEnvironment: true,
    });
    const receipt = await reopened.core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("failed");
    expect(JSON.stringify(receipt)).toContain("Observer failed");
    const job = required(
      Object.values(
        required(
          await reopened.core.harness.snapshot(WorkJobs, String(work), context),
        ).jobs,
      )[0],
    );
    expect(job.status).toMatchObject({ state: "uncertain" });
    expect(job.cancel).not.toBeNull();
    expect(
      await reopened.core.harness.commit(
        (tx) => required(reopened).jobs.activity.pending(tx, work),
        context,
      ),
    ).toBe(false);
  } finally {
    await first.core.close();
    await reopened?.core.close();
    await box.close();
  }
}, 20_000);

it.each([
  ["a live environment", false],
  ["a vanished environment", true],
])(
  "an aborted observer with %s records the job uncertain and fails the Assignment",
  async (_, lost) => {
    const box = await sandbox();
    const fixture = await host(box, { command: "sleep 10" });
    try {
      const ticket = await startTicket(fixture.core, {
        content: "Run command",
        key: "observer-abort",
      });
      const work = await assignment(fixture.core, ticket);
      await until(() => fixture.turns >= 2, "command to start");
      if (lost) {
        await box.lose();
      }
      const observer = required(
        (
          await fixture.core.harness.commit(
            (tx) => tx.scanTasks({ kind: "kaeno.command" }, 10),
            context,
          )
        ).items[0],
      );
      await fixture.core.harness.abortTask(observer.id, context);
      expect(
        (await fixture.core.harness.waitForTask(observer.id, context)).state,
      ).toMatchObject({ status: "terminal", outcome: { status: "aborted" } });
      const job = required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      );
      expect(job.status).toMatchObject({
        state: "uncertain",
        reason: "Observer aborted",
      });
      expect(job.settled).toBe(true);
      const receipt = await fixture.core.harness.waitForTask(work, context);
      expect(JSON.stringify(receipt)).toContain("failed");
      expect(JSON.stringify(receipt)).toContain("Observer aborted");
    } finally {
      await fixture.core.close();
      await box.close();
    }
  },
  20_000,
);

it("owner abort frees the environment without waiting for an unreachable command to settle", async () => {
  const box = await sandbox();
  const fixture = await host(box, {
    command: "sleep 10",
    unreachableAfterMs: 3000,
  });
  try {
    const ticket = await startTicket(fixture.core, {
      content: "Run command",
      key: "vanished-abort",
    });
    const work = await assignment(fixture.core, ticket);
    await until(() => fixture.turns >= 2, "command to start");
    await box.lose();
    await fixture.core.harness.abortTask(work, context);
    await fixture.core.harness.waitForTask(work, context);
    await vi.waitFor(() => expect(fixture.suspend).toHaveBeenCalledTimes(1));
    async function job() {
      return required(
        Object.values(
          required(
            await fixture.core.harness.snapshot(
              WorkJobs,
              String(work),
              context,
            ),
          ).jobs,
        )[0],
      );
    }
    expect((await job()).cancel).not.toBeNull();
    expect((await job()).settled).toBe(false);
    await vi.waitFor(async () => expect((await job()).settled).toBe(true), {
      timeout: 10_000,
    });
    expect((await job()).status.state).toBe("uncertain");
  } finally {
    await fixture.core.close();
    await box.close();
  }
}, 20_000);

it.each(["", "x".repeat(100_001)])(
  "rejects an invalid command before persisting a retrying job intent",
  async (command) => {
    const box = await sandbox();
    const fixture = await host(box, { command });
    try {
      const ticket = await startTicket(fixture.core, {
        content: "Run invalid command",
        key: "invalid",
      });
      const work = await assignment(fixture.core, ticket);
      await fixture.core.harness.waitForTask(work, context);
      const ledger = await fixture.core.harness.snapshot(
        WorkJobs,
        String(work),
        context,
      );
      expect(Object.keys(ledger?.jobs ?? {})).toHaveLength(0);
    } finally {
      await fixture.core.close();
      await box.close();
    }
  },
);
