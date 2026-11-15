import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  createRegistry,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { expect, it } from "vitest";
import { parseTaskId } from "../../src/core/durable/index.ts";
import {
  SandboxWorkEnvironment,
  type SandboxProvider,
} from "../../src/extensions/execution/index.ts";

it("serializes release with admission and never deletes a newer assignment's workspace", async () => {
  const harness = await Harness.open(
    new MemoryStorage(),
    { registry: createRegistry(), models: createModels() },
    context,
  );
  const events: string[] = [];
  let admit: (() => void) | undefined;
  let provisioned: (() => void) | undefined;
  const provisioning = new Promise<void>((resolve) => {
    provisioned = resolve;
  });
  const admission = new Promise<void>((resolve) => {
    admit = resolve;
  });
  let provisions = 0;
  const provider: SandboxProvider = {
    identity: "test:sandbox-release",
    ensure: async () => {
      provisions++;
      if (provisions === 2) {
        provisioned?.();
        await admission;
      }
      events.push("ensure");
    },
    stop: async () => {
      events.push("stop");
    },
    remove: async () => {
      events.push("remove");
    },
    reconcile: async () => {},
    executionEnvironment: async () =>
      new NodeExecutionEnv({ cwd: process.cwd() }),
  };
  try {
    const conversation = await harness.createConversation(
      { ownership: { kind: "ownerless" } },
      context,
    );
    const oldWork = { workId: parseTaskId(1), conversationId: conversation.id };
    const newWork = { workId: parseTaskId(2), conversationId: conversation.id };
    const environment = new SandboxWorkEnvironment({
      sandbox: provider,
      image: "test",
      limits: { cpus: 1, memoryBytes: 1024 },
    });
    await environment.ensure(oldWork, harness, context);
    const ensure = environment.ensure(newWork, harness, context);
    await provisioning;
    const release = environment.release(oldWork, harness);
    const suspend = environment.suspend(oldWork, harness);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(["ensure"]);
    admit?.();
    await Promise.all([ensure, release, suspend]);
    expect(events).toEqual(["ensure", "ensure"]);
    await environment.release(newWork, harness);
    expect(events).toEqual(["ensure", "ensure", "remove"]);
  } finally {
    admit?.();
    await harness.close(context);
  }
});
