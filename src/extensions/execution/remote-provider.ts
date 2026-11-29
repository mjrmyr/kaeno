import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { AgentEnvironment } from "../../core/application/index.ts";
import type {
  ConfiguredExecution,
  ExecutionConfigurationContext,
  ExecutionProvider,
} from "./configuration.ts";

const remoteConfigurationSchema = z.strictObject({
  url: z
    .url({ protocol: /^https?$/, normalize: true })
    .refine(
      (url) => url === `${new URL(url).origin}/`,
      "Expected an HTTP(S) origin",
    )
    .transform((url) => new URL(url).origin),
  token: z.string().min(32),
  cwd: z.string().min(1),
});

const environmentIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const namedRemoteConfigurationSchema = z.strictObject({
  default: environmentIdSchema,
  environments: z.record(environmentIdSchema, remoteConfigurationSchema),
});

function remoteEnvironment(
  { url, token, cwd }: z.output<typeof remoteConfigurationSchema>,
  configuration: ExecutionConfigurationContext,
): AgentEnvironment {
  return {
    identity: JSON.stringify({ provider: "remote", url, cwd }),
    cwd,
    async ensure(_agent, _runtime, context) {
      const timeout = AbortSignal.timeout(5000);
      const signal = context.abortSignal
        ? AbortSignal.any([context.abortSignal, timeout])
        : timeout;
      try {
        const response = await fetch(`${url}/healthz`, {
          signal,
          redirect: "error",
        });
        await response.body?.cancel();
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
      } catch (error) {
        throw new Error(`Cannot reach envd at ${url}: ${String(error)}`, {
          cause: error,
        });
      }
    },
    async release() {},
    async reconcile() {},
    async executionEnvironment(target) {
      return configuration.createEnvironment({
        url,
        token,
        id: `remote:${target.conversationId}`,
        cwd: target.cwd ?? cwd,
      });
    },
  };
}

async function loadRemoteConfiguration(
  path: string,
  configuration: ExecutionConfigurationContext,
): Promise<ConfiguredExecution> {
  const input = z
    .union([remoteConfigurationSchema, namedRemoteConfigurationSchema])
    .parse(JSON.parse(await readFile(path, "utf8")));
  if (!("environments" in input)) {
    return {
      environment: remoteEnvironment(input, configuration),
      extensions: [],
    };
  }
  const byId = new Map(
    Object.entries(input.environments).map(([id, endpoint]) => [
      id,
      remoteEnvironment(endpoint, configuration),
    ]),
  );
  const defaultId = input.default;
  const environment = byId.get(defaultId);
  if (!environment) {
    throw new Error(
      `Default execution environment "${defaultId}" is not configured`,
    );
  }
  return {
    environment,
    namedEnvironments: { defaultId, byId },
    extensions: [],
  };
}

export const remoteExecutionProvider: ExecutionProvider = {
  name: "remote",
  loadConfiguration: loadRemoteConfiguration,
};
