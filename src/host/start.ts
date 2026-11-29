import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Server } from "node:http";
import { inspect } from "node:util";
import { z } from "zod";
import { ApiServer } from "../channels/api/index.ts";
import { githubExtension } from "../extensions/github/index.ts";
import { loadWebhooks, WebhookServer } from "../channels/webhooks/index.ts";
import { openKaeno } from "../core/application/index.ts";
import { dockerExecutionProvider } from "../extensions/docker/index.ts";
import { withCommandEnv } from "../extensions/execution/index.ts";
import { kubernetesExecutionProvider } from "../extensions/kubernetes/index.ts";
import { microsandboxExecutionProvider } from "../extensions/microsandbox/index.ts";
import { DEFAULT_AUTH_FILE, FileCredentialStore } from "./auth/index.ts";
import { BoundaryRuntime, BoundaryStore } from "./boundary/index.ts";
import {
  KAENO_ROUTER_SKILLS,
  KAENO_SKILLS,
  loadEnvironment,
  loadExecution,
  parseModelRef,
} from "./composition/index.ts";
import { EGRESS_PROMPT, EgressGateway, EndpointStore } from "./egress/index.ts";
import { openDataDirectory } from "./storage/index.ts";
import { logTaskGraph } from "./trace.ts";

export async function startHost(
  env: NodeJS.ProcessEnv,
): Promise<{ close(): Promise<void> }> {
  await using startup = new AsyncDisposableStack();
  const data = await openDataDirectory(env.KAENO_DATA_DIR ?? "/data");
  startup.defer(() => data.kaeno.close());

  const endpoints = new EndpointStore(data.kaeno);
  const boundaryStore = new BoundaryStore(data.kaeno);
  const boundaries = await BoundaryRuntime.open(boundaryStore, {
    log: (line) => console.log(`boundary: ${line}`),
  });
  startup.defer(() => boundaries.close());

  const configuration = await loadEnvironment({
    extensions: [githubExtension()],
    configFile: env.KAENO_CONFIG ?? ".kaeno/config.json",
    skillSources: [KAENO_SKILLS],
    routerSkills: KAENO_ROUTER_SKILLS,
    sourceMode: z
      .enum(["refresh", "offline"])
      .parse(env.KAENO_SOURCE_MODE ?? "refresh"),
    defaultModel: env.KAENO_DEFAULT_MODEL
      ? parseModelRef(env.KAENO_DEFAULT_MODEL)
      : undefined,
    maxDepth: z.coerce
      .number()
      .int()
      .min(1)
      .max(8)
      .parse(env.KAENO_AGENT_MAX_DEPTH ?? 2),
    maxConcurrent: z.coerce
      .number()
      .int()
      .positive()
      .parse(env.KAENO_AGENT_MAX_CONCURRENT ?? 4),
  });
  for (const diagnostic of configuration.diagnostics) {
    console.error(
      `configuration: ${diagnostic.location}: ${diagnostic.message}`,
    );
  }
  const port = z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .parse(env.PORT ?? 8080);

  const egress = env.KAENO_EGRESS_URL
    ? {
        gateway: new EgressGateway(
          endpoints,
          z.url().parse(env.KAENO_EGRESS_URL),
          {
            log: (line) => console.log(`egress: ${line}`),
            boundaries: {
              listNames: () =>
                boundaryStore.listBoundaries().map(({ name }) => name),
              readDescription: async (name) =>
                (await boundaries.readDeclaration(name)).description,
              performAction: (name, action) =>
                boundaries.performAction(name, action),
            },
          },
        ),
        port: z.coerce
          .number()
          .int()
          .min(1)
          .max(65535)
          .parse(env.KAENO_EGRESS_PORT ?? 8090),
      }
    : undefined;
  const execution = await loadExecution(configuration.execution, [
    dockerExecutionProvider,
    kubernetesExecutionProvider,
    microsandboxExecutionProvider,
  ]);
  const agentSetup = configuration.agent.setup;
  const credentials = new FileCredentialStore(
    env.KAENO_AUTH_FILE ?? DEFAULT_AUTH_FILE,
  );
  if (env.KAENO_AUTH_SEED_FILE) {
    console.log(
      `credential seed: ${await credentials.importSeed(env.KAENO_AUTH_SEED_FILE)}`,
    );
  }
  const models = createModels({ credentials });
  models.setProvider(anthropicProvider());
  models.setProvider(openaiProvider());
  models.setProvider(openrouterProvider());
  const webhooks = await loadWebhooks(env);

  const storage = await openNodeSqliteStorage(data.durableFile);
  startup.defer(() => storage.close(BACKGROUND_CONTEXT));
  const core = await openKaeno({
    storage,
    database: data.kaeno,
    models,
    assistant: configuration.assistant,
    extensions: [...configuration.extensions, ...execution.extensions],
    agent: {
      ...configuration.agent,
      setup: egress
        ? {
            ...agentSetup,
            instructions: [agentSetup.instructions, EGRESS_PROMPT]
              .filter(Boolean)
              .join("\n\n"),
          }
        : agentSetup,
      environment: egress
        ? withCommandEnv(execution.environment, (conversation) => ({
            KAENO_EGRESS_URL: egress.gateway.urlFor(
              `conversation-${conversation}`,
            ),
          }))
        : execution.environment,
    },
    onReport: (error) =>
      console.error("harness:", inspect(error, { depth: null })),
  });
  startup.defer(() => core.close());

  console.log("assistant tools:", configuration.assistant.tools ?? []);
  await logTaskGraph(core.harness);
  await listen(
    new ApiServer(core, env.KAENO_TOKEN, {
      egress: endpoints,
      boundaries: boundaryStore,
    }).server,
    port,
  );
  console.log(`kaeno listening on :${port}`);
  if (egress) {
    await listen(egress.gateway.server, egress.port);
    console.log(`egress gateway listening on :${egress.port}`);
  }
  if (webhooks) {
    await listen(
      new WebhookServer(core, webhooks.sources).server,
      webhooks.port,
    );
    console.log(
      `webhooks listening on :${webhooks.port} for ${webhooks.sources.map((source) => source.name).join(", ")}`,
    );
  }

  const resources = startup.move();
  let closing: Promise<void> | undefined;
  return {
    close() {
      return (closing ??= resources.disposeAsync());
    },
  };

  async function listen(server: Server, port: number): Promise<void> {
    const {
      promise: listening,
      resolve,
      reject,
    } = Promise.withResolvers<void>();
    server.once("error", reject);
    try {
      server.listen(port, resolve);
      await listening;
    } finally {
      server.removeListener("error", reject);
    }
    startup.defer(() => {
      const {
        promise: stopped,
        resolve,
        reject,
      } = Promise.withResolvers<void>();
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
      return stopped;
    });
  }
}
