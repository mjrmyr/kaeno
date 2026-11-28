import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import {
  loadExecution,
  parseEnvironmentConfiguration,
} from "../../src/host/composition/index.ts";
import { dockerExecutionProvider } from "../../src/extensions/docker/index.ts";
import { kubernetesExecutionProvider } from "../../src/extensions/kubernetes/index.ts";
import { microsandboxExecutionProvider } from "../../src/extensions/microsandbox/index.ts";

const providers = [
  dockerExecutionProvider,
  kubernetesExecutionProvider,
  microsandboxExecutionProvider,
];

it("installs and configures providers without loading the native SDK", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-execution-sdk-"));
  try {
    const configFile = join(directory, "backend.json");
    await writeFile(configFile, "{}");
    const script = `
      import { registerHooks } from "node:module";
      registerHooks({ resolve(specifier, context, next) {
        if (specifier === "microsandbox") throw new Error("Native SDK must stay unloaded");
        return next(specifier, context);
      }});
      const { loadExecution } = await import(${JSON.stringify(resolve("src/host/composition/index.ts"))});
      const { dockerExecutionProvider } = await import(${JSON.stringify(resolve("src/extensions/docker/index.ts"))});
      const { kubernetesExecutionProvider } = await import(${JSON.stringify(resolve("src/extensions/kubernetes/index.ts"))});
      const { microsandboxExecutionProvider } = await import(${JSON.stringify(resolve("src/extensions/microsandbox/index.ts"))});
      const installed = [dockerExecutionProvider, kubernetesExecutionProvider, microsandboxExecutionProvider];
      for (const provider of ["docker", "microsandbox"]) {
        await loadExecution({provider, configFile: process.argv[1]}, installed);
      }
      console.log("Configured without native SDK");
    `;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script, configFile],
      { timeout: 10_000 },
    );
    expect(stdout).toContain("Configured without native SDK");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("constructs interchangeable installed backends with native extensions and stable target identities", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-execution-config-"));
  try {
    const configFile = join(directory, "config.json");
    const base = { sourceDirectory: "sources" };
    const dockerConfig = parseEnvironmentConfiguration(
      base,
      configFile,
    ).execution;
    await writeFile(join(directory, "docker.json"), "{}");
    const docker = await loadExecution(dockerConfig, providers);
    expect(docker.environment.cwd).toBe("/workspace");
    expect(docker.extensions).toEqual([]);
    expect(docker.environment.identity).toBe(
      (await loadExecution(dockerConfig, providers)).environment.identity,
    );

    await writeFile(join(directory, "microsandbox.json"), "{}");
    const vmConfig = parseEnvironmentConfiguration(
      {
        ...base,
        execution: {
          provider: "microsandbox",
          configFile: "microsandbox.json",
        },
      },
      configFile,
    ).execution;
    const microvm = await loadExecution(vmConfig, providers);
    expect(microvm.environment.cwd).toBe(docker.environment.cwd);
    expect(microvm.extensions).toEqual([]);
    expect(microvm.environment.identity).not.toBe(docker.environment.identity);
    expect(microvm.environment.identity).toBe(
      (await loadExecution(vmConfig, providers)).environment.identity,
    );

    await writeFile(
      join(directory, "cluster.json"),
      JSON.stringify({
        namespace: "kaeno",
        owner: "personal",
        image: "worker:v1",
        caFile: null,
        resources: {
          requests: { cpu: "100m", memory: "128Mi" },
          limits: { cpu: "1", memory: "1Gi" },
        },
      }),
    );
    const kubernetesConfig = parseEnvironmentConfiguration(
      {
        ...base,
        execution: { provider: "kubernetes", configFile: "cluster.json" },
      },
      configFile,
    ).execution;
    const kubernetes = await loadExecution(kubernetesConfig, providers);
    expect(kubernetes.environment.cwd).toBe(docker.environment.cwd);
    expect(kubernetes.environment.identity).not.toBe(
      docker.environment.identity,
    );
    expect(kubernetes.environment.identity).not.toBe(
      microvm.environment.identity,
    );
    expect(kubernetes.environment.identity).toBe(
      (await loadExecution(kubernetesConfig, providers)).environment.identity,
    );
    expect(
      kubernetes.extensions.map((extension) => extension.durable.name),
    ).toEqual(["kaeno-kubernetes"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
