import type { SandboxLimits, SandboxProvider } from "./sandbox-provider.ts";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type {
  KaenoExtension,
  WorkEnvironment,
} from "../../core/application/index.ts";

export interface ConfiguredExecution {
  readonly environment: WorkEnvironment;
  readonly extensions: readonly KaenoExtension[];
}

export interface ExecutionConfigurationContext {
  readonly defaultNamespace: string;
  createSandboxEnvironment(options: {
    sandbox: SandboxProvider;
    image: string;
    limits: SandboxLimits;
  }): WorkEnvironment;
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
