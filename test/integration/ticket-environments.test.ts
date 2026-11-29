import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { expect, it, vi } from "vitest";
import { ApiServer } from "../../src/channels/api/index.ts";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  EnvironmentServer,
  remoteExecutionProvider,
} from "../../src/extensions/execution/index.ts";
import {
  loadEnvironment,
  loadExecution,
} from "../../src/host/composition/index.ts";
import { isRouterRequest, ticketWhen } from "../mocks/router.ts";

async function listen(
  server: Server,
  resources: AsyncDisposableStack,
): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  resources.defer(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a TCP address");
  }
  return `http://127.0.0.1:${address.port}`;
}

it("pins tickets to named remote endpoints across restart and rejects a conflicting follow-up", async () => {
  await using resources = new AsyncDisposableStack();
  const directory = await mkdtemp(join(tmpdir(), "kaeno-ticket-environments-"));
  resources.defer(() => rm(directory, { recursive: true, force: true }));
  const configFile = join(directory, "kaeno.json");
  async function endpoint(name: string) {
    const cwd = join(directory, name);
    await mkdir(cwd);
    const token = randomUUID();
    const server = new EnvironmentServer(
      token,
      (cwd) => new NodeExecutionEnv({ cwd }),
    ).server;
    return { cwd, token, url: await listen(server, resources) };
  }
  const mac = await endpoint("mac");
  const vm = await endpoint("vm");
  await writeFile(
    configFile,
    JSON.stringify({
      defaultModel: "faux/faux-1",
      execution: { provider: "remote", configFile: "remote.json" },
    }),
  );
  const remoteConfigFile = join(directory, "remote.json");
  await writeFile(
    remoteConfigFile,
    JSON.stringify({ default: "mac", environments: { mac, vm } }),
  );
  const configuration = await loadEnvironment({ configFile });
  let refusedSwitch = "";
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(
    Array.from({ length: 40 }, () => async (request) => {
      const last = request.messages.findLast(
        (message) => message.role !== "system",
      );
      if (isRouterRequest(request)) {
        if (last?.role === "toolResult") {
          const result = JSON.stringify(last.content);
          if (result.includes("cannot switch")) {
            refusedSwitch = result;
          }
          return fauxAssistantMessage("Routed");
        }
        const message = JSON.stringify(last?.content);
        const trigger = /<trigger id=\\"(t[0-9]+)\\"/.exec(message)?.[1];
        if (!trigger) {
          return fauxAssistantMessage("Acknowledged");
        }
        const ticket = /ATTACH (k[0-9]+)/.exec(message)?.[1];
        return fauxAssistantMessage(
          [
            fauxToolCall("route", {
              items: ticket
                ? [{ trigger, kind: "attach", ticket }]
                : [
                    {
                      trigger,
                      kind: "accept",
                      title: "Marker task",
                      ack: "Starting",
                    },
                  ],
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (last?.role === "toolResult") {
        return fauxAssistantMessage(JSON.stringify(last.content));
      }
      const marker = /WRITE (mac-marker|vm-marker)/.exec(
        JSON.stringify(last?.content),
      )?.[1];
      const call = marker
        ? fauxToolCall("write", { path: "marker.txt", content: marker })
        : fauxToolCall("read", { path: "marker.txt" });
      return fauxAssistantMessage([call], { stopReason: "toolUse" });
    }),
  );

  const apiToken = randomUUID();
  async function open(session: AsyncDisposableStack) {
    const execution = await loadExecution(configuration.execution, [
      remoteExecutionProvider,
    ]);
    const database = new DatabaseSync(join(directory, "kaeno.sqlite"));
    session.defer(() => database.close());
    const core = await openKaeno({
      database,
      storage: await openNodeSqliteStorage(join(directory, "durable.sqlite")),
      models,
      assistant: configuration.assistant,
      extensions: [...configuration.extensions, ...execution.extensions],
      agent: {
        ...configuration.agent,
        namedEnvironments: execution.namedEnvironments,
      },
    });
    session.defer(() => core.close());
    const url = await listen(new ApiServer(core, apiToken).server, session);
    async function send(thread: string, text: string, environmentId?: string) {
      return fetch(`${url}/v1/threads/${thread}/turn`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ requestId: randomUUID(), text, environmentId }),
      });
    }
    return { core, send };
  }

  {
    await using session = new AsyncDisposableStack();
    const { core, send } = await open(session);
    const unknown = await send("invalid", "WRITE mac-marker", "missing");
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("Unknown execution environment");
    expect((await send("mac", "WRITE mac-marker")).status).toBe(202);
    const first = await ticketWhen(
      core,
      "k1",
      (ticket) => ticket.status === "idle",
      "the Mac write",
    );
    expect(first.environmentId).toBe("mac");
    expect((await send("vm", "WRITE vm-marker", "vm")).status).toBe(202);
    const second = await ticketWhen(
      core,
      "k2",
      (ticket) => ticket.status === "idle",
      "the VM write",
    );
    expect(second.environmentId).toBe("vm");
    expect(await readFile(join(mac.cwd, "marker.txt"), "utf8")).toBe(
      "mac-marker",
    );
    expect(await readFile(join(vm.cwd, "marker.txt"), "utf8")).toBe(
      "vm-marker",
    );
  }
  await writeFile(
    remoteConfigFile,
    JSON.stringify({ default: "vm", environments: { mac, vm } }),
  );
  {
    await using session = new AsyncDisposableStack();
    const { core, send } = await open(session);
    expect((await send("mac", "ATTACH k1", "vm")).status).toBe(202);
    await vi.waitFor(() =>
      expect(refusedSwitch).toContain("Ticket k1 cannot switch"),
    );
    for (const [thread, id, marker] of [
      ["mac", "k1", "mac-marker"],
      ["vm", "k2", "vm-marker"],
    ]) {
      expect((await send(thread, `ATTACH ${id}`)).status).toBe(202);
      const ticket = await ticketWhen(
        core,
        id,
        (ticket) => ticket.assignments.length === 2 && ticket.status === "idle",
        `the read on ${id}`,
      );
      expect(ticket.environmentId).toBe(thread);
      expect(ticket.reports.at(-1)?.summary).toContain(marker);
    }
  }
  await writeFile(
    remoteConfigFile,
    JSON.stringify({ default: "vm", environments: { vm } }),
  );
  {
    await using session = new AsyncDisposableStack();
    const { core, send } = await open(session);
    expect((await send("mac", "ATTACH k1")).status).toBe(202);
    const ticket = await ticketWhen(
      core,
      "k1",
      (ticket) => ticket.reports.at(-1)?.state === "failed",
      "the missing endpoint report",
    );
    expect(ticket.reports.at(-1)?.summary).toContain(
      'Execution environment "mac" is not configured',
    );
    expect(ticket.assignments).toHaveLength(2);
  }
});
