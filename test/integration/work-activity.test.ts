import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  type WorkActivity,
  type WorkEnvironment,
} from "../../src/core/application/index.ts";
import {
  assignment,
  isRouterRequest,
  ROUTER_ASSISTANT_TOOLS,
  startTicket,
} from "../mocks/router.ts";

async function createFixture(waiting = false) {
  const provider = fauxProvider();
  const models = createModels();
  models.setProvider(provider.provider);
  let pending = true;
  let turns = 0;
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
    Array.from({ length: 100 }, () => async (request) => {
      if (isRouterRequest(request)) {
        return answer("ROUTER ACK");
      }
      turns++;
      if (waiting && turns === 1) {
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
      return answer(
        pending
          ? "Premature tests passed"
          : "Fresh verified report after activity settled",
      );
    }),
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
      setup: { model, instructions: "WORKER", tools: ["report"] },
      tools: ["report"],
      activity,
      environment: {
        identity: "test:activity",
        cwd: "/workspace",
        ensure: async () => {},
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
    get turns() {
      return turns;
    },
    get cancelRequested() {
      return cancelRequested;
    },
    settle: () => {
      pending = false;
    },
  };
}

it("a final-looking answer cannot finish WORK while managed activity remains; a fresh turn is required", async () => {
  const fixture = await createFixture();
  try {
    await vi.waitFor(() => expect(fixture.turns).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(
      (await fixture.core.harness.getTask(fixture.workId, context))?.state
        .status,
    ).not.toBe("terminal");
    expect(fixture.suspend).not.toHaveBeenCalled();
    fixture.settle();
    await fixture.core.harness.waitForTask(fixture.workId, context);
    await vi.waitFor(() => expect(fixture.suspend).toHaveBeenCalledTimes(1));
    expect(fixture.turns).toBeGreaterThanOrEqual(2);
    expect(fixture.suspend).toHaveBeenCalledTimes(1);
  } finally {
    fixture.settle();
    await fixture.core.close();
  }
});

it("waiting with managed activity keeps its Assignment and environment instead of handing off", async () => {
  const fixture = await createFixture(true);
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
