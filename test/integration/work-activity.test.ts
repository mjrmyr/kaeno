import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type TaskId } from "@earendil-works/pi-durable";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  type WorkActivity,
  type WorkEnvironment,
} from "../../src/core/application/index.ts";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import {
  assignment,
  hangingResponse,
  isRouterRequest,
  ROUTER_ASSISTANT_TOOLS,
  sinceLastAnswer,
  startTicket,
  ticketConversation,
} from "../mocks/router.ts";

const SETTLED_NUDGE = "has settled";

async function createFixture(mode: "final" | "waiting" | "children" = "final") {
  const provider = fauxProvider();
  const models = createModels();
  models.setProvider(provider.provider);
  let pending = mode !== "children";
  let turns = 0;
  let nudges = 0;
  const workIds: TaskId[] = [];
  let cancelRequested = false;
  const release = vi.fn<WorkEnvironment["release"]>(async () => {});
  const suspend = vi.fn<NonNullable<WorkEnvironment["suspend"]>>(
    async () => {},
  );
  const activity: WorkActivity = {
    pending: async () => pending,
    cancel: async () => {
      cancelRequested = true;
    },
  };
  provider.setResponses(
    Array.from(
      { length: 100 },
      () => async (request, options, state, model) => {
        if (isRouterRequest(request)) {
          return answer("ROUTER ACK");
        }
        const parent = getCurrentSystemPrompt(request.messages).includes(
          "generic child workers",
        );
        if (mode === "children" && !parent) {
          return hangingResponse().response(request, options, state, model);
        }
        turns++;
        const input = sinceLastAnswer(request);
        if (input.includes(SETTLED_NUDGE)) {
          nudges++;
        }
        if (mode === "children") {
          if (input.includes(SETTLED_NUDGE)) {
            return answer("Fresh verified report after children settled");
          }
          return request.messages.some(
            (message) =>
              message.role === "toolResult" &&
              message.toolName === "start_work",
          )
            ? answer("Waiting for child")
            : answer(
                [fauxToolCall("start_work", { title: "Child", brief: "Hang" })],
                { stopReason: "toolUse" },
              );
        }
        if (mode === "waiting" && turns === 1) {
          return answer(
            [
              fauxToolCall("report", {
                state: "waiting",
                text: "Need context, job still running",
              }),
            ],
            { stopReason: "toolUse" },
          );
        }
        if (input.includes("Managed command completion")) {
          return answer("Verified report answering the command completion");
        }
        return answer(
          pending
            ? "Premature tests passed"
            : "Fresh verified report after activity settled",
        );
      },
    ),
  );
  const model = { provider: "faux", modelId: "faux-1" };
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    work: {
      setup: {
        model,
        instructions: "WORKER",
        tools: mode === "children" ? ["report", "start_work"] : ["report"],
      },
      tools: ["report", "start_work"],
      maxConcurrent: 3,
      activity,
      environment: {
        identity: "test:activity",
        cwd: "/workspace",
        ensure: async (work) => {
          if (!workIds.includes(work.workId)) {
            workIds.push(work.workId);
          }
        },
        release,
        suspend,
        reconcile: async () => {},
        executionEnvironment: async () => undefined,
      },
    },
  });
  const ticket = await startTicket(core, {
    title: "Activity",
    content: "Run work",
    key: "activity",
  });
  const workId = await assignment(core, ticket);
  return {
    core,
    ticket,
    workId,
    release,
    suspend,
    workIds,
    get turns() {
      return turns;
    },
    get nudges() {
      return nudges;
    },
    get cancelRequested() {
      return cancelRequested;
    },
    settle: () => {
      pending = false;
    },
  };
}

async function parkedOn(
  fixture: Awaited<ReturnType<typeof createFixture>>,
  previous?: unknown,
): Promise<unknown> {
  let parked: unknown;
  await vi.waitFor(async () => {
    const checkpoint = (
      await fixture.core.harness.getTask(fixture.workId, context)
    )?.state.checkpoint;
    expect(checkpoint).toMatchObject({ awaiting: "activity" });
    expect(checkpoint).not.toEqual(previous);
    parked = checkpoint;
  });
  return parked;
}

it("a final-looking answer cannot finish WORK while managed activity remains; the completion answer is the report", async () => {
  const fixture = await createFixture();
  try {
    const premature = await parkedOn(fixture);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(
      (await fixture.core.harness.getTask(fixture.workId, context))?.state
        .status,
    ).not.toBe("terminal");
    expect(fixture.suspend).not.toHaveBeenCalled();
    const conversation = await fixture.core.harness.conversation(
      await ticketConversation(fixture.core, fixture.ticket),
      context,
    );
    const completion = await conversation?.submit(
      {
        type: "input",
        requestId: "job:test:terminal",
        whenBusy: "followUp",
        content: "Managed command completion (execution evidence): exit 0",
      },
      context,
    );
    await vi.waitFor(async () =>
      expect((await completion?.status(context))?.status).toBe("done"),
    );
    await parkedOn(fixture, premature);
    fixture.settle();
    const outcome = await fixture.core.harness.waitForTask(
      fixture.workId,
      context,
    );
    expect(JSON.stringify(outcome)).toContain(
      "Verified report answering the command completion",
    );
    expect(fixture.turns).toBe(2);
    expect(fixture.nudges).toBe(0);
    await vi.waitFor(() => expect(fixture.suspend).toHaveBeenCalledTimes(1));
  } finally {
    fixture.settle();
    await fixture.core.close();
  }
});

it("children that end without reporting still wake WORK with a nudge", async () => {
  const fixture = await createFixture("children");
  try {
    await vi.waitFor(() => expect(fixture.workIds).toHaveLength(2));
    await vi.waitFor(async () => {
      expect(
        (await fixture.core.harness.getTask(fixture.workId, context))?.state
          .checkpoint,
      ).toMatchObject({ awaiting: "children" });
    });
    const child = fixture.workIds.find((id) => id !== fixture.workId);
    if (child === undefined) {
      throw new Error("Missing child");
    }
    await fixture.core.harness.abortTask(child, context);
    const outcome = await fixture.core.harness.waitForTask(
      fixture.workId,
      context,
    );
    expect(JSON.stringify(outcome)).toContain(
      "Fresh verified report after children settled",
    );
    expect(fixture.nudges).toBe(1);
  } finally {
    await fixture.core.close();
  }
});

it("waiting with managed activity keeps its Assignment and environment instead of handing off", async () => {
  const fixture = await createFixture("waiting");
  try {
    await vi.waitFor(() => expect(fixture.turns).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(fixture.suspend).not.toHaveBeenCalled();
    expect(
      (await fixture.core.harness.getTask(fixture.workId, context))?.state
        .status,
    ).not.toBe("terminal");
    expect(fixture.cancelRequested).toBe(false);
  } finally {
    fixture.settle();
    await fixture.core.close();
  }
});

it("owner cancellation retains the reservation until durable activity cancellation settles", async () => {
  const fixture = await createFixture();
  try {
    await vi.waitFor(() => expect(fixture.turns).toBeGreaterThan(0));
    const stopping = fixture.core.harness.abortTask(fixture.workId, context);
    await vi.waitFor(() => expect(fixture.cancelRequested).toBe(true));
    expect(fixture.suspend).not.toHaveBeenCalled();
    fixture.settle();
    await stopping;
    await fixture.core.harness.waitForTask(fixture.workId, context);
    await vi.waitFor(() => expect(fixture.suspend).toHaveBeenCalledTimes(1));
    expect(fixture.suspend).toHaveBeenCalledTimes(1);
  } finally {
    fixture.settle();
    await fixture.core.close();
  }
});
