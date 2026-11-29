import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { defineExtension, MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import {
  openKaeno,
  type KaenoChannel,
} from "../../src/core/application/index.ts";

const assistant = {
  model: { provider: "faux", modelId: "faux-1" },
  instructions: "Assist",
};

it("starts channels before scheduling resumes and aborts before reverse cleanup", async () => {
  const events: string[] = [];
  function channel(name: string): KaenoChannel {
    return {
      start: async (core, signal) => {
        expect((await core.harness.inspect(context)).scheduling).toBe("paused");
        events.push(`start:${name}`);
        signal.addEventListener("abort", () => events.push(`abort:${name}`), {
          once: true,
        });
        return async () => {
          expect(signal.aborted).toBe(true);
          events.push(`close:${name}`);
        };
      },
    };
  }
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    agent: {
      setup: {
        model: { provider: "faux", modelId: "faux-1" },
        instructions: "AGENT",
        tools: [],
      },
      tools: [],
    },
    storage: new MemoryStorage(),
    models: createModels(),
    assistant,
    channels: [channel("first"), channel("second")],
  });
  await core.close();
  await core.close();
  expect(events).toEqual([
    "start:first",
    "start:second",
    "abort:first",
    "abort:second",
    "close:second",
    "close:first",
  ]);
});

it("cleans up started channels and extensions when a later channel fails to start", async () => {
  const events: string[] = [];
  await expect(
    openKaeno({
      database: new DatabaseSync(":memory:"),
      agent: {
        setup: {
          model: { provider: "faux", modelId: "faux-1" },
          instructions: "AGENT",
          tools: [],
        },
        tools: [],
      },
      storage: new MemoryStorage(),
      models: createModels(),
      assistant,
      extensions: [
        {
          durable: defineExtension({ name: "service" }),
          start: async () => {
            events.push("start:extension");
            return async () => {
              events.push("close:extension");
            };
          },
        },
      ],
      channels: [
        {
          start: async (_core, signal) => {
            events.push("start:channel");
            signal.addEventListener(
              "abort",
              () => events.push("abort:channel"),
              { once: true },
            );
            return async () => {
              events.push("close:channel");
            };
          },
        },
        {
          start: async () => {
            throw new Error("listener failed");
          },
        },
      ],
    }),
  ).rejects.toThrow("listener failed");
  expect(events).toEqual([
    "start:extension",
    "start:channel",
    "abort:channel",
    "close:channel",
    "close:extension",
  ]);
});
