import {
  RemoteExecutionEnv,
  SandboxAgentEnvironment,
  type ConfiguredExecution,
  type ExecutionProvider,
} from "../../extensions/execution/index.ts";
import type { ExecutionConfiguration } from "./configuration.ts";

export async function loadExecution(
  config: ExecutionConfiguration,
  providers: readonly ExecutionProvider[],
): Promise<ConfiguredExecution> {
  const installed = new Map<string, ExecutionProvider>();
  for (const provider of providers) {
    if (installed.has(provider.name)) {
      throw new Error(`Duplicate execution provider "${provider.name}"`);
    }
    installed.set(provider.name, provider);
  }
  const provider = installed.get(config.provider);
  if (!provider) {
    throw new Error(
      `Unknown execution provider "${config.provider}". Installed: ${[...installed.keys()].join(", ") || "(none)"}.`,
    );
  }
  return provider.loadConfiguration(config.configFile, {
    createSandboxEnvironment: (options) => new SandboxAgentEnvironment(options),
    createEnvironment: ({ url, token, id, cwd }) =>
      new RemoteExecutionEnv(url, token, id, cwd, fetch),
  });
}
