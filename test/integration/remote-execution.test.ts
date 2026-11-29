import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { expect, it } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  EnvironmentServer,
  remoteExecutionProvider,
} from "../../src/extensions/execution/index.ts";
import {
  loadEnvironment,
  loadExecution,
} from "../../src/host/composition/index.ts";
import { isRouterRequest, startTicket, ticketWhen } from "../mocks/router.ts";

it("runs an agent against an existing workspace and reports when the endpoint is offline", async () => {
  await using resources = new AsyncDisposableStack();
  const directory = await mkdtemp(join(tmpdir(), "kaeno-remote-"));
  resources.defer(() => rm(directory, { recursive: true, force: true }));
  const token = "a".repeat(32);
  const server = new EnvironmentServer(
    token,
    (cwd) => new NodeExecutionEnv({ cwd }),
  ).server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  resources.defer(async () => {
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  const configFile = join(directory, "kaeno.json");
  const endpointUrl = `http://127.0.0.1:${address.port}`;
  await writeFile(
    configFile,
    JSON.stringify({
      defaultModel: "faux/faux-1",
      execution: { provider: "remote", configFile: "remote.json" },
    }),
  );
  await writeFile(
    join(directory, "remote.json"),
    JSON.stringify({ url: endpointUrl, token, cwd: directory }),
  );
  const configuration = await loadEnvironment({ configFile });
  const execution = await loadExecution(configuration.execution, [
    remoteExecutionProvider,
  ]);
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(
    Array.from({ length: 10 }, () => async (request) => {
      if (isRouterRequest(request)) {
        return fauxAssistantMessage("Acknowledged");
      }
      if (request.messages.at(-1)?.role === "toolResult") {
        return fauxAssistantMessage("Wrote marker");
      }
      return fauxAssistantMessage(
        [
          fauxToolCall("write", {
            path: "marker.txt",
            content: "written by Kaeno",
          }),
        ],
        { stopReason: "toolUse" },
      );
    }),
  );
  const database = new DatabaseSync(":memory:");
  resources.defer(() => database.close());
  const core = await openKaeno({
    database,
    storage: new MemoryStorage(),
    models,
    assistant: configuration.assistant,
    extensions: [...configuration.extensions, ...execution.extensions],
    agent: { ...configuration.agent, environment: execution.environment },
  });
  resources.defer(() => core.close());
  const ticket = await startTicket(core, { content: "Write the marker" });
  await ticketWhen(
    core,
    ticket,
    (value) => value.reports.some((report) => report.state === "ready"),
    "the completed write",
  );
  expect(await readFile(join(directory, "marker.txt"), "utf8")).toBe(
    "written by Kaeno",
  );

  await new Promise<void>((resolve) => server.close(() => resolve()));
  const offlineTicket = await startTicket(core, {
    content: "Write while the endpoint is offline",
  });
  const failed = await ticketWhen(
    core,
    offlineTicket,
    (value) => value.reports.length > 0,
    "the offline report",
  );
  expect(failed.reports.at(-1)?.summary).toContain(
    `Cannot reach envd at ${endpointUrl}`,
  );
});
