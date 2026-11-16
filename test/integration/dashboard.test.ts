import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { ApiServer } from "../../src/channels/api/index.ts";
import { openKaeno } from "../../src/core/application/index.ts";
import { startTicket, ticketWhen } from "../mocks/router.ts";

it("the dashboard shows tickets with their worker transcript and serves its page without the token", async () => {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(
    Array.from(
      { length: 10 },
      () => async (request) =>
        fauxAssistantMessage(
          getCurrentSystemPrompt(request.messages).includes("WORKER")
            ? "WORKER_RESULT"
            : "ok",
        ),
    ),
  );
  const model = { provider: "faux", modelId: "faux-1" };
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: { model, instructions: "Assist" },
    extensions: [],
    work: {
      setup: { model, instructions: "WORKER", tools: [] },
      tools: [],
    },
  });
  const token = "dashboard-test-token-with-32-chars";
  const headers = { authorization: `Bearer ${token}` };
  const api = new ApiServer(core, token).server;
  try {
    const ticket = await startTicket(core, {
      content: "Summarize the repo",
      title: "Summarize",
    });
    await ticketWhen(core, ticket, (value) => value.reports.length > 0);
    await new Promise<void>((resolve) => api.listen(0, resolve));
    const address = api.address();
    const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;

    const page = await fetch(`${base}/dashboard`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<title>Kaeno</title>");
    expect((await fetch(`${base}/v1/dashboard`)).status).toBe(401);

    const overview = await (
      await fetch(`${base}/v1/dashboard`, { headers })
    ).json();
    expect(overview.router.conversation).toEqual(expect.any(Number));
    const listed = overview.tickets.find(
      (value: { id: string }) => value.id === ticket,
    );
    expect(listed).toMatchObject({
      title: "Summarize",
      cost: expect.any(Number),
    });

    const latest = await (
      await fetch(
        `${base}/v1/conversations/${listed.conversation}/entries?limit=500`,
        { headers },
      )
    ).json();
    expect(JSON.stringify(latest.entries)).toContain("WORKER_RESULT");
    const ids = latest.entries.map((entry: { id: number }) => entry.id);
    expect(ids).toEqual([...ids].sort((left, right) => left - right));

    const after = await (
      await fetch(
        `${base}/v1/conversations/${listed.conversation}/entries?after=${ids.at(-2)}`,
        { headers },
      )
    ).json();
    expect(after.entries.map((entry: { id: number }) => entry.id)).toEqual([
      ids.at(-1),
    ]);
    const before = await (
      await fetch(
        `${base}/v1/conversations/${listed.conversation}/entries?before=${ids[1]}`,
        { headers },
      )
    ).json();
    expect(before.entries.map((entry: { id: number }) => entry.id)).toEqual([
      ids[0],
    ]);
  } finally {
    api.close();
    await core.close();
  }
});
