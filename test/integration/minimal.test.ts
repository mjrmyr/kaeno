import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { AgentDoc } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openKaeno, type Kaeno } from "../../src/core/application/index.ts";

it("reopens Kaeno with its router and required AGENT", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-minimal-"));
  let core: Kaeno | undefined;
  async function open() {
    return openKaeno({
      database: new DatabaseSync(":memory:"),
      agent: {
        setup: {
          model: { provider: "faux", modelId: "faux-1" },
          instructions: "AGENT",
          tools: [],
        },
        tools: [],
      },
      storage: await openNodeSqliteStorage(join(directory, "core.sqlite")),
      models: createModels(),
      assistant: {
        model: { provider: "openai", modelId: "example" },
        instructions: "Be helpful",
      },
    });
  }
  try {
    core = await open();
    expect(core.agent).toBeDefined();
    const id = await core.router.routerConversation(context);
    const binding = await core.harness.snapshot(AgentDoc, id, context);
    expect(binding).toMatchObject({ tools: [] });
    expect(binding?.instructions).toMatch(/^# Routing\n/);
    expect(binding?.instructions).toContain("# Kaeno\nBe helpful");
    expect(binding?.instructions).toContain(
      "Every ticket runs with a generic agent",
    );
    expect(binding?.instructions).not.toContain("AGENT is unavailable");
    await core.close();
    core = await open();
    expect(await core.router.routerConversation(context)).toBe(id);
    expect(await core.harness.snapshot(AgentDoc, id, context)).toEqual(binding);
    expect((await core.harness.inspect(context)).scheduling).toBe("running");
  } finally {
    await core?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
