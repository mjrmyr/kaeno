import type { SandboxLimits, SandboxProvider } from "./sandbox-provider.ts";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type {
  KaenoExtension,
  AgentEnvironment,
  AgentOptions,
} from "../../core/application/index.ts";

export interface ConfiguredExecution {
  readonly environment: AgentEnvironment;
  readonly namedEnvironments?: NonNullable<AgentOptions["namedEnvironments"]>;
  readonly extensions: readonly KaenoExtension[];
}

export interface ExecutionConfigurationContext {
  createSandboxEnvironment(options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
  }): AgentEnvironment;
  createEnvironment(input: {
    url: string;
    token: string;
    id: string;
    cwd: string;
  }): ExecutionEnv;
}

export type ExecutionConfigurationLoader = (
  path: string,
  context: ExecutionConfigurationContext,
) => Promise<ConfiguredExecution>;

export interface ExecutionProvider {
  readonly name: string;
  readonly loadConfiguration: ExecutionConfigurationLoader;
}
