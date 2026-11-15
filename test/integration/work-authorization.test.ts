import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it, vi } from "vitest";
import {
  openKaeno,
  parseConversationId,
  type WorkOptions,
} from "../../src/core/application/index.ts";
import { WorkIndex } from "../../src/core/work/index.ts";
import {
  assignment,
  hangingResponse,
  isRouterRequest,
  ROUTER_ASSISTANT_TOOLS,
  startTicket,
  until,
} from "../mocks/router.ts";

async function fixture(
  authorize: NonNullable<WorkOptions["authorize"]>,
  worker: FauxResponseFactory,
) {
  const provider = fauxProvider();
  const models = createModels();
  models.setProvider(provider.provider);
  provider.setResponses(
    Array.from(
      { length: 40 },
      () =>
        async (...args) =>
          isRouterRequest(args[0]) ? answer("ACK") : worker(...args),
    ),
  );
  const model = { provider: "faux", modelId: "faux-1" };
  const ensure = vi.fn<() => Promise<void>>(async () => {});
  const suspend = vi.fn<() => Promise<void>>(async () => {});
  const core = await openKaeno({
    storage: new MemoryStorage(),
    models,
    assistant: {
      model,
      instructions: "ROUTER",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    work: {
      setup: { model, instructions: "WORKER", tools: ["start_work"] },
      tools: ["start_work"],
      authorize,
      environment: {
        identity: "test:authorization",
        cwd: "/workspace",
        ensure,
        suspend,
        release: async () => {},
        reconcile: async () => {},
        executionEnvironment: async () => undefined,
      },
    },
  });
  return { core, ensure, suspend };
}

it("checks a root Assignment's target rather than the router and preserves denied inputs", async () => {
  const targets: number[] = [];
  let workerTurns = 0;
  const { core, ensure } = await fixture(
    async (_tx, conversation) => {
      targets.push(Number(conversation));
      throw new Error("grant revoked");
    },
    async () => {
      workerTurns++;
      return answer("must not execute");
    },
  );
  try {
    const id = await startTicket(core, {
      key: "denied",
      content: "Bounded task",
    });
    await until(
      async () =>
        (await core.router.ticket(id, context)).reports.some(
          (report) => report.state === "failed",
        ),
      "denied launch report",
    );
    const ticket = await core.router.ticket(id, context);
    expect(targets).toContain(ticket.conversation);
    expect(targets).not.toContain(
      Number(await core.router.routerConversation(context)),
    );
    expect(ticket.assignments).toHaveLength(0);
    expect(ticket.pending).toHaveLength(1);
    expect(ticket.status).toBe("idle");
    expect(workerTurns).toBe(0);
    expect(ensure).not.toHaveBeenCalled();
  } finally {
    await core.close();
  }
});

it("does not admit a child after its parent's execution authority is withdrawn", async () => {
  let active = true;
  let requested = false;
  const { core } = await fixture(
    async () => {
      if (!active) {
        throw new Error("grant revoked before child admission");
      }
    },
    async () => {
      if (!requested) {
        requested = true;
        active = false;
        return answer(
          [
            fauxToolCall("start_work", {
              title: "Out of authority",
              brief: "Must not start",
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      return answer("No new work");
    },
  );
  try {
    const id = await startTicket(core, {
      key: "child-denied",
      content: "Bounded task",
    });
    const work = await assignment(core, id);
    const receipt = await core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("revoked");
    const ticket = await core.router.ticket(id, context);
    const index = await core.harness.snapshot(
      WorkIndex,
      parseConversationId(ticket.conversation),
      context,
    );
    expect(Object.keys(index?.launches ?? {})).toHaveLength(0);
  } finally {
    await core.close();
  }
});

it("expires a running inference even without an environment health-check callback", async () => {
  let deadline = 0;
  const blocked = hangingResponse();
  const { core, suspend } = await fixture(async () => {
    deadline ||= Date.now() + 500;
    return { deadline };
  }, blocked.response);
  try {
    const id = await startTicket(core, {
      key: "expired",
      content: "Bounded task",
    });
    const work = await assignment(core, id);
    await blocked.started;
    const receipt = await core.harness.waitForTask(work, context);
    expect(JSON.stringify(receipt)).toContain("authorization expired");
    expect(Date.now() - deadline).toBeLessThan(2000);
    await until(
      () => suspend.mock.calls.length === 1,
      "revoked Assignment environment suspension",
    );
  } finally {
    await core.close();
  }
});
