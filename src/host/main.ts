import { supervisionServer } from "../channels/supervision/index.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { watchEvents, type ConversationId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { Server } from "node:http";
import { z } from "zod";
import { openKaeno } from "../core/application/index.ts";
import { DEFAULT_AUTH_FILE, FileCredentialStore } from "./auth/index.ts";
import { loadEnvironment, loadExecution } from "./composition/index.ts";
import { openDataDirectory } from "./storage/index.ts";
import { composeHistory, composeMemory } from "./composition/index.ts";
import {
  loadGitHub,
  composeProactive,
  composeSupervision,
} from "./composition/index.ts";
import { parseModelRef } from "./composition/index.ts";
import { ApiServer } from "../channels/api/index.ts";
import { loadTelegram } from "../channels/telegram/index.ts";
import { loadWebhooks, WebhookServer } from "../channels/webhooks/index.ts";

import { loadMcpConfiguration } from "../extensions/mcp/index.ts";
import { Memory, MemoryStore } from "../extensions/memory/index.ts";
import { Routines, RoutineStore } from "../extensions/routines/index.ts";
import { loadZoteroConfiguration } from "../extensions/zotero/index.ts";
import { jobsExtension, cancelCommand } from "../extensions/jobs/index.ts";
import { browserExtension } from "../extensions/browser/index.ts";
import { dockerExecutionProvider } from "../extensions/docker/index.ts";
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
const history = composeHistory(data.kaeno);
const historyTools = history.contribution;
// Owner memory belongs to the assistant only: workers get the facts they need in their brief.
const memoryTools = composeMemory(memory);
const routines = new Routines(new RoutineStore(data.kaeno), (error) =>
  console.error("routines:", error),
);
// Kaeno may list routines; only the owner creates, changes or runs them.
const routineTools = { runtime: routines.extension() };
// CLI installs only remote execution providers; admission still negotiates the
// daemon capability before spawning. Installation performs no backend I/O.
const jobs = jobsExtension();
const commandTools = { runtime: jobs };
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
const github = await loadGitHub(process.env.KAENO_GITHUB_CONFIG);
const githubExtensions = [github.extension];
const zoteroTools = process.env.KAENO_ZOTERO_CONFIG
  ? [
      {
        runtime: await loadZoteroConfiguration(process.env.KAENO_ZOTERO_CONFIG),
      },
    ]
  : [];
const configuration = await loadEnvironment({
  extensions: [
    ...githubExtensions,
    browser.extension,
    memoryTools,
    historyTools,
    routineTools,
    commandTools,
    ...zoteroTools,
    ...(mcp?.extensions ?? []),
  ],
  policy: (base) => ({
    assistant: {
      available: [
        ...base.assistant.available,
        memoryTools,
        historyTools,
        routineTools,
      ],
      defaults: [
        ...base.assistant.defaults,
        memoryTools,
        historyTools,
        routineTools,
      ],
    },
    worker: {
      available: [
        ...base.worker.available,
        commandTools,
        ...githubExtensions,
        browser.extension,
        ...zoteroTools,
        ...(mcp?.policy.worker.available ?? []),
      ],
      defaults: [
        ...base.worker.defaults,
        commandTools,
        ...githubExtensions,
        browser.live,
        ...zoteroTools,
        ...(mcp?.policy.worker.defaults ?? []),
      ],
    },
  }),
  configFile: process.env.KAENO_CONFIG ?? ".kaeno/config.json",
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

const execution = await loadExecution(
  configuration.execution,
  data.durableFile,
  [
    dockerExecutionProvider,
    kubernetesExecutionProvider,
    microsandboxExecutionProvider,
  ],
);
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
  if (webhooks?.sources.some((source) => source.name === "github")) {
    throw new Error(
      "Configure GitHub conversation webhooks only in KAENO_GITHUB_CONFIG, not both webhook configurations",
    );
  }
  if (webhooks && webhooks.port !== github.webhooks.port) {
    throw new Error("GitHub and generic webhook listener ports must match");
  }
  webhooks = {
    port: github.webhooks.port,
    sources: [...(webhooks?.sources ?? []), github.webhooks.source],
  };
}
const supervisionEvidence = await composeSupervision({
  publications: github.extension.runtime !== undefined,
});
const core = await openKaeno({
  channels: [
    ...(telegram ? [telegram] : []),
    ...(github.channel ? [github.channel] : []),
  ],
  storage: await openNodeSqliteStorage(data.durableFile),
  models,
  assistant: configuration.assistant,
  supervisionEvidence,
  extensions: [...configuration.extensions, ...execution.extensions],
  ...(github.channel ? { sources: { github: "candidate" as const } } : {}),
  ...(github.channel && execution.environment
    ? { proactive: composeProactive(configuration) }
    : {}),
  work: {
    ...configuration.work,
    environment: execution.environment,
    activity: jobs.activity,
  },
  onReport: (error) => console.error("harness:", error),
});
history.start(core.harness, (error) => console.error("history:", error));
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
        await history.close();
        await core.close();
      } finally {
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
    new ApiServer(core, token, { memory: new Memory(memory), routines }).server,
    port,
  );
  console.log(`kaeno listening on :${port}`);
  if (process.env.KAENO_SUPERVISION_TOKEN) {
    if (process.env.KAENO_SUPERVISION_TOKEN === token) {
      throw new Error("Supervision must not use owner credential");
    }
    await listen(
      supervisionServer(
        {
          evidence: (ticket) =>
            core.router.supervisionEvidence(ticket, BACKGROUND_CONTEXT),
          interrupt: (request) =>
            core.router.supervisionInterrupt(
              request,
              process.env.KAENO_SUPERVISION_INTERRUPT_ASSIGNMENT === "true",
              BACKGROUND_CONTEXT,
            ),
          stopJob:
            process.env.KAENO_SUPERVISION_STOP_JOB === "true"
              ? (request) =>
                  core.router.supervisionStopJob(
                    request,
                    cancelCommand,
                    BACKGROUND_CONTEXT,
                  )
              : undefined,
          nudge:
            process.env.KAENO_SUPERVISION_NUDGE === "true"
              ? (request) =>
                  core.router.supervisionNudge(
                    request,
                    true,
                    BACKGROUND_CONTEXT,
                  )
              : undefined,
          snapshot: (cursor, limit) =>
            core.router.supervisionSnapshot(cursor, limit, BACKGROUND_CONTEXT),
        },
        process.env.KAENO_SUPERVISION_TOKEN,
      ),
      z.coerce
        .number()
        .int()
        .min(1)
        .max(65535)
        .parse(process.env.KAENO_SUPERVISION_PORT ?? 8082),
    );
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
          console.error(error);
          process.exit(1);
        },
      );
    });
  }
} catch (error) {
  await close();
  throw error;
}
