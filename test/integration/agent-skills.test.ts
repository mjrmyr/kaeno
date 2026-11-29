import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { AgentDoc, MemoryStorage } from "@earendil-works/pi-durable";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import { loadEnvironment } from "../../src/host/composition/index.ts";
import { ask } from "../mocks/router.ts";

it("lets the router discover and read bundled egress guidance lazily", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-bundled-skills-"));
  try {
    const configFile = join(directory, "config.json");
    await writeFile(
      configFile,
      JSON.stringify({ defaultModel: "faux/faux-1" }),
    );
    const config = await loadEnvironment({ configFile });
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    let prompt = "";
    let listed = "";
    let read = "";
    faux.setResponses([
      async (request) => {
        prompt = getCurrentSystemPrompt(request.messages);
        return fauxAssistantMessage([fauxToolCall("list_skills", {})], {
          stopReason: "toolUse",
        });
      },
      async (request) => {
        listed = JSON.stringify(
          request.messages.findLast((message) => message.role === "toolResult"),
        );
        return fauxAssistantMessage(
          [fauxToolCall("read_skill", { skill: "egress" })],
          { stopReason: "toolUse" },
        );
      },
      async (request) => {
        read = JSON.stringify(
          request.messages.findLast((message) => message.role === "toolResult"),
        );
        return fauxAssistantMessage("Loaded egress guidance");
      },
    ]);
    const core = await openKaeno({
      database: new DatabaseSync(":memory:"),
      ...config,
      storage: new MemoryStorage(),
      models,
    });
    try {
      expect(
        await ask(core, "Discover the available guidance and read it"),
      ).toBe("Loaded egress guidance");
      expect(prompt).toContain("Use list_skills");
      expect(prompt).toContain("Use read_skill");
      expect(prompt).not.toContain("kaeno:egress");
      expect(listed).toContain("kaeno:egress");
      expect(read).toContain("# Egress endpoints");
      expect(read).toContain("Kaeno never holds service credentials");
      expect(read).not.toContain('"isError":true');
      const id = await core.router.routerConversation(context);
      expect(
        (await core.harness.snapshot(AgentDoc, id, context))?.tools,
      ).toEqual(expect.arrayContaining(["list_skills", "read_skill"]));
      expect(config.agent.setup.bindings).toEqual([]);
    } finally {
      await core.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
