import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  MemoryStore,
  MEMORY_TOOLS,
} from "../../src/extensions/memory/index.ts";
import { composeMemory } from "../../src/host/composition/index.ts";
import { receive, settle, until } from "../mocks/router.ts";

it("retrieves bounded contextual memory from the live owner request but not system evidence", async () => {
  const database = new DatabaseSync(":memory:");
  const store = new MemoryStore(database);
  store.save({
    id: "orion",
    kind: "memory",
    title: "Orion owner configuration",
    text: "Orion launch uses pnpm",
    savedAt: 1,
  });
  store.save({
    id: "lyra",
    kind: "memory",
    title: "Lyra private thermostat",
    text: "Lyra thermostat target eighteen",
    savedAt: 2,
  });
  const provider = fauxProvider();
  const models = createModels();
  models.setProvider(provider.provider);
  const prompts: string[] = [];
  provider.setResponses(
    Array.from({ length: 10 }, () => async (request) => {
      prompts.push(getCurrentSystemPrompt(request.messages));
      return answer("Acknowledged");
    }),
  );
  const memory = composeMemory(store);
  const model = { provider: "faux", modelId: "faux-1" };
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: { model, instructions: "ROUTER", tools: [...MEMORY_TOOLS] },
    extensions: [memory.runtime],
    work: { setup: { model, instructions: "WORKER", tools: [] }, tools: [] },
  });
  try {
    await receive(core, "Orion?", { key: "owner-request" });
    await until(() => prompts.length > 0, "owner memory prompt");
    await settle(core);
    expect(prompts[0]).toContain("Orion owner configuration");
    expect(prompts[0]).not.toContain("Lyra private thermostat");
    await core.harness.commit(
      (tx) =>
        core.router.receive(tx, {
          key: "test:system-evidence",
          source: "test",
          threads: ["test:evidence"],
          actor: "worker",
          authority: "system",
          content: "Lyra",
        }),
      context,
    );
    await until(() => prompts.length > 1, "system evidence prompt");
    await settle(core);
    expect(prompts.at(-1)).not.toContain("Lyra private thermostat");
    expect(prompts.at(-1)).not.toContain("Orion owner configuration");
  } finally {
    await core.close();
    database.close();
  }
});
