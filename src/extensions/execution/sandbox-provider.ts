import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

export interface SandboxIdentity {
  id: string;
  token: string;
  image: string;
}

export interface SandboxLimits {
  cpus: number;
  memoryBytes: number;
}

export interface SandboxOptions {
  cwd: string;
  limits: SandboxLimits;
}

export interface SandboxProvider {
  readonly identity: string;
  ensure(
    sandbox: SandboxIdentity,
    options: SandboxOptions,
    signal?: AbortSignal,
  ): Promise<void>;
  executionEnvironment(
    sandbox: SandboxIdentity,
    cwd: string,
  ): Promise<ExecutionEnv>;
  stop(sandbox: SandboxIdentity): Promise<void>;
  remove(sandbox: SandboxIdentity): Promise<void>;
  reconcile(active: readonly SandboxIdentity[]): Promise<void>;
}
