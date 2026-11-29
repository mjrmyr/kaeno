import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  openKaeno,
  type AgentEnvironment,
} from "../../src/core/application/index.ts";
import {
  RemoteExecutionEnv,
  withCommandEnv,
} from "../../src/extensions/execution/index.ts";
import { GITHUB_CREATED_THREADS } from "../../src/extensions/github/index.ts";
import {
  EgressGateway,
  EndpointStore,
  egressCaller,
  followForCaller,
} from "../../src/host/egress/index.ts";
import { startTicket, ticketConversation } from "../mocks/router.ts";

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP listener");
  }
  return `http://127.0.0.1:${address.port}`;
}

it("has the ticket follow a pull request its sandbox opens, whatever the backend calls the sandbox", async () => {
  const github = await listen(
    createServer((req, res) => {
      res.writeHead(req.method === "POST" ? 201 : 200);
      res.end(
        JSON.stringify({
          number: 12,
          base: { repo: { full_name: "owner/repo" } },
        }),
      );
    }),
  );
  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("github", { upstream: github, headers: {} });
  const model = { provider: "faux", modelId: "faux-1" };
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models: createModels(),
    assistant: { model, instructions: "Router" },
    agent: { setup: { model, instructions: "Agent", tools: [] }, tools: [] },
  });
  try {
    const gateway = new EgressGateway(store, "http://placeholder", {
      created: GITHUB_CREATED_THREADS,
      follow: (caller, thread) => followForCaller(core, caller, thread),
    });
    const base = await listen(gateway.server);
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response(
          `${JSON.stringify({ ret: { ok: true, value: { exitCode: 0 } } })}\n`,
        ),
    );
    const kubernetes: AgentEnvironment = {
      identity: "kubernetes:kaeno",
      cwd: "/workspace",
      ensure: async () => {},
      release: async () => {},
      reconcile: async () => {},
      executionEnvironment: async () =>
        new RemoteExecutionEnv(
          "http://pod",
          "secret",
          "kubernetes:kaeno/kaeno-agent-abc",
          "/workspace",
          transport,
        ),
    };
    const environment = withCommandEnv(kubernetes, (conversation) => ({
      KAENO_EGRESS_URL: gateway.urlFor(egressCaller(conversation)),
    }));
    const ticket = await startTicket(core, { content: "Open a PR" });

    const env = await environment.executionEnvironment(
      {
        conversationId: await ticketConversation(core, ticket),
        read: core.harness,
      },
      context,
    );
    await env?.exec("git push", { env: { GIT_TERMINAL_PROMPT: "0" } }, context);
    const sent = z
      .object({
        args: z.tuple([
          z.string(),
          z.object({ env: z.record(z.string(), z.string()) }),
        ]),
      })
      .parse(JSON.parse(z.string().parse(transport.mock.calls[0][1]?.body)));
    const egress = sent.args[1].env.KAENO_EGRESS_URL.replace(
      "http://placeholder",
      base,
    );
    expect(sent.args[1].env.GIT_TERMINAL_PROMPT).toBe("0");

    const created = await fetch(`${egress}/github/repos/owner/repo/pulls`, {
      method: "POST",
      body: "{}",
    });

    expect(created.status).toBe(201);
    expect((await core.router.ticket(ticket, context)).followed).toEqual([
      "github:owner/repo#12",
    ]);
  } finally {
    await core.close();
  }
});
