import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { Type } from "@earendil-works/pi-ai";
import {
  loadEnvironment,
  parseEnvironmentConfiguration,
  DEFAULT_MODEL,
  KAENO_PERSONA,
  parseModelRef,
} from "./index.ts";

const roots: string[] = [];
async function put(path: string, text: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, text);
}
async function fixture(overrides: Record<string, unknown> = {}) {
  const root = await mkdtemp(join(tmpdir(), "kaeno-bundled-skills-"));
  roots.push(root);
  const configFile = join(root, "config.json");
  await put(configFile, JSON.stringify(overrides));
  return { root, configFile };
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});
const workspaceExtension = {
  runtime: {
    durable: defineExtension({
      name: "workspace",
      tools: [
        defineTool({
          name: "inspect_workspace",
          description: "Inspect the agent workspace",
          parameters: Type.Object({}),
          execute: async () => ({}),
        }),
      ],
    }),
  },
};
function assigned(setup: {
  bindings?: readonly { owner: string; value: unknown }[];
}) {
  return setup.bindings?.find((binding) => binding.owner === "kaeno-skills")
    ?.value;
}

it("starts with bundled router skills and a generic agent setup without a source cache", async () => {
  const { root, configFile } = await fixture();
  const config = await loadEnvironment({ configFile });
  expect(config.assistant.instructions).toBe(KAENO_PERSONA);
  expect(config.assistant.model).toEqual(DEFAULT_MODEL);
  expect(config.agent.setup.model).toEqual(DEFAULT_MODEL);
  expect(config.agent.setup.instructions).toBe("");
  expect(config.agent.setup.bindings).toEqual([]);
  expect(config.agent.setup.tools).toEqual(
    expect.arrayContaining(["read", "bash", "start_agent", "report"]),
  );
  expect(config.assistant.tools).toContain("route");
  expect(config.assistant.tools).not.toContain("bash");
  expect(config.assistant.tools).not.toContain("start_agent");
  for (const tool of ["memory_search", "list_routines"]) {
    expect(config.assistant.tools).toContain(tool);
    expect(config.agent.tools).not.toContain(tool);
  }
  expect(assigned(config.assistant)).toEqual({
    skills: [
      expect.objectContaining({
        id: "kaeno:egress",
        documents: { "SKILL.md": expect.stringContaining("egress") },
      }),
    ],
  });
  expect(await readdir(root)).toEqual(["config.json"]);
});

it("does not load external skills, personas or legacy assistant files", async () => {
  const { root, configFile } = await fixture();
  await put(join(root, "agents/kaeno.md"), "OVERRIDE PERSONA");
  await put(join(root, ".kaeno/AGENT.md"), "OVERRIDE PERSONA");
  await put(join(root, "skills/custom/SKILL.md"), "invalid external skill");
  const config = await loadEnvironment({ configFile });
  expect(config.assistant.instructions).toBe(KAENO_PERSONA);
  expect(assigned(config.assistant)).toEqual({
    skills: [expect.objectContaining({ id: "kaeno:egress" })],
  });
});

it("uses environment model override before configuration before builtin", async () => {
  const { configFile } = await fixture({
    defaultModel: "anthropic/custom/model",
  });
  const configured = await loadEnvironment({ configFile });
  expect(configured.assistant.model).toEqual({
    provider: "anthropic",
    modelId: "custom/model",
  });
  expect(configured.agent.setup.model).toEqual(configured.assistant.model);
  const model = { provider: "faux", modelId: "override" };
  const overridden = await loadEnvironment({ configFile, defaultModel: model });
  expect(overridden.assistant.model).toEqual(model);
  expect(overridden.agent.setup.model).toEqual(model);
});
it.each(["", "openai", "/model", "openai/"])(
  "rejects malformed model %j",
  (value) => {
    expect(() => parseModelRef(value)).toThrow("provider/model-id");
  },
);
it.each([undefined, ["kaeno:*"], ["kaeno:egress"]])(
  "keeps bundled egress guidance on the router only (selection %j)",
  async (skills) => {
    const { configFile } = await fixture(skills ? { skills } : {});
    const config = await loadEnvironment({ configFile });
    expect(assigned(config.assistant)).toEqual({
      skills: [expect.objectContaining({ id: "kaeno:egress" })],
    });
    expect(assigned(config.agent.setup)).toBeUndefined();
  },
);
it("allows bundled skills to be disabled explicitly", async () => {
  const { configFile } = await fixture({ skills: [] });
  const config = await loadEnvironment({ configFile });
  expect(assigned(config.assistant)).toBeUndefined();
  expect(assigned(config.agent.setup)).toBeUndefined();
});
it.each(["local:guide", "owner/repo:guide", "kaeno:missing"])(
  "rejects unavailable skill %s",
  async (skill) => {
    const { configFile } = await fixture({ skills: [skill] });
    await expect(loadEnvironment({ configFile })).rejects.toThrow(
      "unknown skill",
    );
  },
);
it("keeps agent-only extension tools outside the router role", async () => {
  const { configFile } = await fixture();
  const config = await loadEnvironment({
    configFile,
    extensions: [workspaceExtension],
    policy: (base) => ({
      ...base,
      agent: {
        available: [...base.agent.available, workspaceExtension],
        defaults: [...base.agent.defaults, workspaceExtension],
      },
    }),
  });
  expect(config.assistant.tools).not.toContain("inspect_workspace");
  expect(config.agent.setup.tools).toContain("inspect_workspace");
  expect(config.agent.tools).toContain("inspect_workspace");
});
it("rejects role defaults outside their available tools", async () => {
  const { configFile } = await fixture();
  await expect(
    loadEnvironment({
      configFile,
      policy: (base) => ({
        ...base,
        agent: { available: [{ tools: [] }], defaults: base.agent.defaults },
      }),
    }),
  ).rejects.toThrow("outside policy availability");
});
it("rejects extensions claiming the shared skills owner", async () => {
  const { configFile } = await fixture();
  await expect(
    loadEnvironment({
      configFile,
      extensions: [
        { runtime: { durable: defineExtension({ name: "kaeno-skills" }) } },
      ],
    }),
  ).rejects.toThrow("Duplicate or reserved extension");
});
it.each([
  { sourceDirectory: "./sources" },
  { skillRepositories: [] },
  { localDefinitions: { skills: [] } },
  { unexpected: true },
])("rejects removed source configuration and unknown fields (%j)", (fields) => {
  expect(() =>
    parseEnvironmentConfiguration(fields, "/tmp/config.json"),
  ).toThrow("Invalid Kaeno configuration");
});
it("defaults to Docker and resolves execution configuration relative to the owner config", () => {
  expect(
    parseEnvironmentConfiguration({}, "/owner/config.json").execution,
  ).toEqual({
    provider: "docker",
    configFile: "/owner/docker.json",
  });
  for (const provider of ["kubernetes", "docker", "custom-remote"]) {
    expect(
      parseEnvironmentConfiguration(
        {
          execution: { provider, configFile: "./backends/runtime.json" },
        },
        "/owner/config.json",
      ).execution,
    ).toEqual({ provider, configFile: "/owner/backends/runtime.json" });
  }
  for (const execution of [
    { provider: "", configFile: "empty.json" },
    { provider: "docker" },
    { provider: "kubernetes", configFile: "" },
    { provider: "docker", configFile: "docker.json", cpus: 1 },
  ]) {
    expect(() =>
      parseEnvironmentConfiguration({ execution }, "/owner/config.json"),
    ).toThrow("execution");
  }
});
