import { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage as answer,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { receive, until } from "../../../test/mocks/router.ts";
import { openKaeno } from "./index.ts";

it("routes and delegates to generic agents without agent arguments or catalogs", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const prompts: string[] = [];
  let routed = false;
  let delegated = false;
  faux.setResponses(
    Array.from({ length: 40 }, () => async (request) => {
      const prompt = getCurrentSystemPrompt(request.messages);
      prompts.push(prompt);
      if (prompt.includes("You are a Kaeno agent")) {
        if (!delegated && prompt.includes("start_agent")) {
          delegated = true;
          return answer(
            [
              fauxToolCall("start_agent", {
                title: "Child",
                brief: "Verify the delegated result.",
              }),
            ],
            { stopReason: "toolUse" },
          );
        }
        return answer("Verified result.");
      }
      if (!routed) {
        routed = true;
        return answer(
          [
            fauxToolCall("route", {
              items: [
                {
                  trigger: "t1",
                  kind: "accept",
                  title: "Job",
                  ack: "I will verify the result.",
                },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      return answer("");
    }),
  );
  const model = { provider: "faux", modelId: "faux-1" };
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: { model, instructions: "", tools: ["route", "reply"] },
    agent: {
      setup: { model, instructions: "", tools: ["start_agent"] },
      tools: ["start_agent"],
      maxDepth: 2,
      maxConcurrent: 3,
    },
  });
  try {
    await receive(core, "Please verify this result.");
    await until(async () => {
      const agentRuns = await core.harness.commit(
        async (tx) => (await tx.scanTasks({ kind: "kaeno.agent" }, 10)).items,
        context,
      );
      return (
        agentRuns.length === 2 &&
        agentRuns.every((record) => record.state.status === "terminal")
      );
    }, "both generic agents to finish");
    const ticket = await core.router.ticket("k1", context);
    expect(ticket.agent).toBe("kaeno:agent");
    const agentRuns = await core.harness.commit(
      async (tx) => (await tx.scanTasks({ kind: "kaeno.agent" }, 10)).items,
      context,
    );
    for (const record of agentRuns) {
      expect(record.input).toMatchObject({ agent: "kaeno:agent" });
      expect(record.input).toHaveProperty("plan", {
        setup: { model, instructions: "", tools: ["start_agent"] },
      });
    }
    expect(
      prompts.some((prompt) => prompt.includes("generic child agents")),
    ).toBe(true);
    expect(prompts.join("\n")).not.toMatch(
      /Agents you can start|Agents for tickets|Pick an agent/,
    );
  } finally {
    await core.close();
  }
}, 15000);
