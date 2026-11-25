import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { watchEvents, type ConversationId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Server } from "node:http";
import { inspect } from "node:util";
import { z } from "zod";
import { openKaeno } from "../core/application/index.ts";
import { DEFAULT_AUTH_FILE, FileCredentialStore } from "./auth/index.ts";
import {
  composeMemory,
  KAENO_ROUTER_SKILLS,
  KAENO_SKILLS,
  loadEnvironment,
  loadExecution,
  loadGitHub,
} from "./composition/index.ts";
import { openDataDirectory } from "./storage/index.ts";
import {
  EGRESS_PROMPT,
  EgressGateway,
  EndpointStore,
  egressCaller,
  followForCaller,
} from "./egress/index.ts";
import { WebhookSecretStore } from "./webhooks/index.ts";
import {
  BoundaryProposals,
  BoundaryRuntime,
  BoundaryStore,
} from "./boundary/index.ts";
import { parseModelRef } from "./composition/index.ts";
import { ApiServer } from "../channels/api/index.ts";
import { loadTelegram } from "../channels/telegram/index.ts";
import { loadWebhooks, WebhookServer } from "../channels/webhooks/index.ts";

import { loadMcpConfiguration } from "../extensions/mcp/index.ts";
import { Memory, MemoryStore } from "../extensions/memory/index.ts";
import { Routines, RoutineStore } from "../extensions/routines/index.ts";
import { browserExtension } from "../extensions/browser/index.ts";
import { dockerExecutionProvider } from "../extensions/docker/index.ts";
import { withCommandEnv } from "../extensions/execution/index.ts";
import { kubernetesExecutionProvider } from "../extensions/kubernetes/index.ts";
import { microsandboxExecutionProvider } from "../extensions/microsandbox/index.ts";

const token = process.env.KAENO_TOKEN ?? "";
if (token.length < 32) {
  throw new Error(
    "Set KAENO_TOKEN to a secret of at least 32 characters; API clients send it as a bearer token",
  );
}
const data = await openDataDirectory(process.env.KAENO_DATA_DIR ?? "/data");
const memory = new MemoryStore(data.kaeno);
const memoryTools = composeMemory(memory);
const routines = new Routines(new RoutineStore(data.kaeno), (error) =>
  console.error("routines:", inspect(error, { depth: null })),
);
const routineTools = { runtime: routines.extension() };
const mcp = process.env.KAENO_MCP_CONFIG
  ? await loadMcpConfiguration(process.env.KAENO_MCP_CONFIG)
  : undefined;
for (const diagnostic of mcp?.diagnostics ?? []) {
  console.error(`mcp: ${diagnostic}`);
}
const browser = await browserExtension();
for (const diagnostic of browser.diagnostics) {
  console.error(`mcp: ${diagnostic}`);
}
const endpoints = new EndpointStore(data.kaeno);
const webhookSecrets = new WebhookSecretStore(data.kaeno);
const boundaryStore = new BoundaryStore(data.kaeno);
const boundaries = await BoundaryRuntime.open(boundaryStore, {
  log: (line) => console.log(`boundary: ${line}`),
});
const proposals = new BoundaryProposals(boundaryStore, boundaries);
const github = await loadGitHub(
  process.env.KAENO_GITHUB_CONFIG,
  endpoints,
  () => webhookSecrets.get("github"),
);
const configuration = await loadEnvironment({
  extensions: [
    github.extension,
    browser.extension,
    memoryTools,
    routineTools,
    ...(mcp?.extensions ?? []),
  ],
  policy: (base) => ({
    assistant: {
      available: [...base.assistant.available, memoryTools, routineTools],
      defaults: [...base.assistant.defaults, memoryTools, routineTools],
    },
    worker: {
      available: [
        ...base.worker.available,
        browser.extension,
        ...(mcp?.policy.worker.available ?? []),
      ],
      defaults: [
        ...base.worker.defaults,
        browser.live,
        ...(mcp?.policy.worker.defaults ?? []),
      ],
    },
  }),
  configFile: process.env.KAENO_CONFIG ?? ".kaeno/config.json",
  skillSources: [KAENO_SKILLS],
  routerSkills: KAENO_ROUTER_SKILLS,
  sourceMode: z
    .enum(["refresh", "offline"])
    .parse(process.env.KAENO_SOURCE_MODE ?? "refresh"),
  defaultModel: process.env.KAENO_DEFAULT_MODEL
    ? parseModelRef(process.env.KAENO_DEFAULT_MODEL)
    : undefined,
  maxDepth: z.coerce
    .number()
    .int()
    .min(1)
    .max(8)
    .parse(process.env.KAENO_WORK_MAX_DEPTH ?? 2),
  maxConcurrent: z.coerce
    .number()
    .int()
    .positive()
    .parse(process.env.KAENO_WORK_MAX_CONCURRENT ?? 4),
});
for (const diagnostic of configuration.diagnostics) {
  console.error(`configuration: ${diagnostic.location}: ${diagnostic.message}`);
}
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT ?? 8080);

const egress = process.env.KAENO_EGRESS_URL
  ? {
      gateway: new EgressGateway(
        endpoints,
        z.url().parse(process.env.KAENO_EGRESS_URL),
        {
          log: (line) => console.log(`egress: ${line}`),
          boundaries: {
            listNames: () =>
              boundaryStore.listBoundaries().map(({ name }) => name),
            readDescription: async (name) =>
              (await boundaries.readDeclaration(name)).description,
            performAction: (name, action) =>
              boundaries.performAction(name, action),
            readSources: (name) => proposals.readSources(name),
            proposeBoundary: (name, source, proposedBy) =>
              proposals.proposeBoundary(name, source, proposedBy),
          },
          created: github.created,
          follow: (caller, thread) => followForCaller(core, caller, thread),
        },
      ),
      port: z.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .parse(process.env.KAENO_EGRESS_PORT ?? 8090),
    }
  : undefined;
const execution = await loadExecution(
  configuration.execution,
  data.durableFile,
  [
    dockerExecutionProvider,
    kubernetesExecutionProvider,
    microsandboxExecutionProvider,
  ],
);
const workSetup = configuration.work.setup;
const credentials = new FileCredentialStore(
  process.env.KAENO_AUTH_FILE ?? DEFAULT_AUTH_FILE,
);
if (process.env.KAENO_AUTH_SEED_FILE) {
  console.log(
    `credential seed: ${await credentials.importSeed(process.env.KAENO_AUTH_SEED_FILE)}`,
  );
}
const models = createModels({ credentials });
models.setProvider(anthropicProvider());
models.setProvider(openaiProvider());
models.setProvider(openrouterProvider());
const telegram = await loadTelegram(process.env);
let webhooks = await loadWebhooks(process.env);
if (github.webhooks) {
  if (webhooks && webhooks.port !== github.webhooks.port) {
    throw new Error("GitHub and generic webhook listener ports must match");
  }
  webhooks = {
    port: github.webhooks.port,
    sources: [...(webhooks?.sources ?? []), github.webhooks.source],
  };
}
const core = await openKaeno({
  channels: [
    ...(telegram ? [telegram] : []),
    ...(github.channel ? [github.channel] : []),
  ],
  storage: await openNodeSqliteStorage(data.durableFile),
  history: data.kaeno,
  models,
  assistant: configuration.assistant,
  ...(github.channel ? { sources: { github: "overheard" as const } } : {}),
  extensions: [...configuration.extensions, ...execution.extensions],
  work: {
    ...configuration.work,
    setup: egress
      ? {
          ...workSetup,
          instructions: [workSetup.instructions, EGRESS_PROMPT]
            .filter(Boolean)
            .join("\n\n"),
        }
      : workSetup,
    environment: egress
      ? withCommandEnv(execution.environment, (conversation) => ({
          KAENO_EGRESS_URL: egress.gateway.urlFor(egressCaller(conversation)),
        }))
      : execution.environment,
  },
  onReport: (error) =>
    console.error("harness:", inspect(error, { depth: null })),
});
const servers: Server[] = [];
let closing: Promise<void> | undefined;
function close(): Promise<void> {
  closing ??= (async () => {
    try {
      for (const current of servers.filter((value) => value.listening)) {
        const stopped = new Promise<void>((resolve, reject) =>
          current.close((error) => (error ? reject(error) : resolve())),
        );
        current.closeAllConnections();
        await stopped;
      }
    } finally {
      try {
        await core.close();
      } finally {
        await boundaries.close();
        data.kaeno.close();
      }
    }
  })();
  return closing;
}
async function listen(current: Server, at: number): Promise<void> {
  servers.push(current);
  await new Promise<void>((resolve, reject) => {
    current.once("error", reject);
    current.listen(at, () => {
      current.removeListener("error", reject);
      resolve();
    });
  });
}
try {
  const trace = await core.harness.watchTaskGraph(BACKGROUND_CONTEXT);
  let previous = trace.value.tasks;
  const observed = new Set<ConversationId>();
  console.log("assistant tools:", configuration.assistant.tools ?? []);
  trace.start(async ({ tasks }) => {
    for (const task of Object.values(tasks)) {
      if (!observed.has(task.conversationId)) {
        const events = await watchEvents(
          core.harness,
          task.conversationId,
          BACKGROUND_CONTEXT,
        );
        observed.add(task.conversationId);
        events.start(async (batch) => {
          for (const event of batch) {
            if (
              event.type === "message_end" ||
              event.type.startsWith("tool_execution_") ||
              event.type.startsWith("auto_retry_") ||
              event.type === "task_failed" ||
              event.type.startsWith("compaction_")
            ) {
              console.log(
                `[conversation ${task.conversationId}]`,
                JSON.stringify(event),
              );
            }
          }
        });
      }
      const before = previous[task.id];
      if (
        JSON.stringify(before?.state) !== JSON.stringify(task.state) ||
        before?.abortRequested !== task.abortRequested
      ) {
        console.log(
          `[conversation ${task.conversationId}] ${task.kind} #${task.id}: ${JSON.stringify(task.state)}${task.abortRequested ? " abort-requested" : ""}`,
        );
      }
    }
    for (const task of Object.values(previous)) {
      if (!tasks[task.id]) {
        console.log(
          `[conversation ${task.conversationId}] ${task.kind} #${task.id}: no longer live`,
        );
      }
    }
    previous = tasks;
  });

  await listen(
    new ApiServer(core, token, {
      memory: new Memory(memory),
      routines,
      egress: endpoints,
      webhooks: webhookSecrets,
      boundaries: boundaryStore,
      proposals,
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

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void close().then(
        () => process.exit(0),
        (error) => {
          console.error(inspect(error, { depth: null }));
          process.exit(1);
        },
      );
    });
  }
} catch (error) {
  await close();
  throw error;
}
