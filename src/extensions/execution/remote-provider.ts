import { readFile } from "node:fs/promises";
import { z } from "zod";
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

async function loadRemoteConfiguration(
  path: string,
  configuration: ExecutionConfigurationContext,
): Promise<ConfiguredExecution> {
  const { url, token, cwd } = remoteConfigurationSchema.parse(
    JSON.parse(await readFile(path, "utf8")),
  );
  return {
    extensions: [],
    environment: {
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
    },
  };
}

export const remoteExecutionProvider: ExecutionProvider = {
  name: "remote",
  loadConfiguration: loadRemoteConfiguration,
};
