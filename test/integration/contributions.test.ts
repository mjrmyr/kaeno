import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { afterEach, expect, it, vi } from "vitest";
import { startTicket } from "../mocks/router.ts";
import {
  openKaeno,
  type AgentEnvironment,
} from "../../src/core/application/index.ts";
import {
  loadEnvironment,
  type InstalledExtension,
  type LoadEnvironmentOptions,
} from "../../src/host/composition/index.ts";

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "kaeno-contributions-"));
  roots.push(root);
  const configFile = join(root, "config.json");
  await writeFile(
    configFile,
    JSON.stringify({ defaultModel: "faux/faux-1", skills: [] }),
  );
  return { root, configFile };
}
function feature(name = "custom") {
  const bind = vi.fn<NonNullable<InstalledExtension["bind"]>>(() => ({
    version: 1,
    value: { scope: name },
  }));
  const extension: InstalledExtension = {
    runtime: {
      durable: defineExtension({
        name,
        tools: ["open", "save"].map((action) =>
          defineTool({
            name: `${name}_${action}`,
            description: action,
            parameters: Type.Object({}),
            execute: async () => ({}),
          }),
        ),
      }),
      validateBinding(binding) {
        if (
          binding.version !== 1 ||
          JSON.stringify(binding.value) !== JSON.stringify({ scope: name })
        ) {
          throw new Error("Wrong private scope");
        }
      },
    },
    bind,
  };
  return { extension, bind };
}
function grant(
  extension: InstalledExtension,
): NonNullable<LoadEnvironmentOptions["policy"]> {
  return (base) => ({
    assistant: {
      available: [...base.assistant.available, extension],
      defaults: [...base.assistant.defaults, extension],
    },
    agent: {
      available: [...base.agent.available, extension],
      defaults: [...base.agent.defaults, extension],
    },
  });
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

it("installs extension runtimes without assigning tools or private bindings", async () => {
  const { configFile } = await fixture();
  const { extension, bind } = feature();
  const config = await loadEnvironment({ configFile, extensions: [extension] });
  expect(config.extensions).toContain(extension.runtime);
  expect(config.assistant.tools).not.toContain("custom_open");
  expect(config.agent.tools).not.toContain("custom_open");
  expect(config.assistant.bindings).toEqual([]);
  expect(bind).not.toHaveBeenCalled();
});
it("binds only explicitly selected extension tools", async () => {
  const { configFile } = await fixture();
  const { extension, bind } = feature();
  const config = await loadEnvironment({
    configFile,
    extensions: [extension],
    policy: (base) => ({
      ...base,
      assistant: {
        available: [...base.assistant.available, extension],
        defaults: [{ tools: ["custom_open", "custom_open"] }],
      },
    }),
  });
  expect(config.assistant.tools).toEqual(["custom_open"]);
  expect(config.assistant.bindings).toContainEqual({
    owner: "custom",
    version: 1,
    value: { scope: "custom" },
  });
  expect(bind).toHaveBeenCalledExactlyOnceWith({
    tools: ["custom_open"],
    skills: [],
  });
});
it.each(["custom_save", "missing"])(
  "rejects tools outside availability: %s",
  async (name) => {
    const { configFile } = await fixture();
    const { extension, bind } = feature();
    await expect(
      loadEnvironment({
        configFile,
        extensions: [extension],
        policy: (base) => ({
          ...base,
          assistant: {
            available: [{ tools: ["custom_open"] }],
            defaults: [{ tools: [name] }],
          },
        }),
      }),
    ).rejects.toThrow(
      name === "missing"
        ? `Policy tool "${name}" is not installed`
        : "outside policy availability",
    );
    expect(bind).not.toHaveBeenCalled();
  },
);
it("derives agent tool approval from availability rather than defaults", async () => {
  const { configFile } = await fixture();
  const { extension, bind } = feature();
  const config = await loadEnvironment({
    configFile,
    extensions: [extension],
    policy: (base) => ({
      ...base,
      agent: {
        ...base.agent,
        available: [...base.agent.available, { tools: ["custom_open"] }],
      },
    }),
  });
  expect(config.agent.tools).toContain("custom_open");
  expect(config.agent.tools).not.toContain("custom_save");
  expect(config.agent.setup.tools).not.toContain("custom_open");
  expect(bind).not.toHaveBeenCalled();
});
it("resolves mixed tool and bundled skill selectors without dropping either", async () => {
  const { configFile } = await fixture();
  const { extension, bind } = feature();
  const selection = { tools: ["custom_open"], skills: ["kaeno:egress"] };
  const config = await loadEnvironment({
    configFile,
    extensions: [extension],
    policy: (base) => ({
      ...base,
      assistant: { available: [selection], defaults: [selection] },
    }),
  });
  expect(config.assistant.tools).toEqual(["custom_open"]);
  expect(config.assistant.bindings).toContainEqual(
    expect.objectContaining({
      owner: "kaeno-skills",
      value: { skills: [expect.objectContaining({ id: "kaeno:egress" })] },
    }),
  );
  expect(bind).toHaveBeenCalledExactlyOnceWith({
    tools: ["custom_open"],
    skills: [],
  });
});
it("rejects defaults outside availability before binding producers run", async () => {
  const { configFile } = await fixture();
  const { extension, bind } = feature();
  await expect(
    loadEnvironment({
      configFile,
      extensions: [extension],
      policy: (base) => ({
        ...base,
        agent: { ...base.agent, defaults: [...base.agent.defaults, extension] },
      }),
    }),
  ).rejects.toThrow("Agent defaults");
  expect(bind).not.toHaveBeenCalled();
});
it("requires installed selector identity and unique extension/tool ownership", async () => {
  const { configFile } = await fixture();
  const { extension } = feature();
  await expect(
    loadEnvironment({
      configFile,
      extensions: [extension],
      policy: grant(feature().extension),
    }),
  ).rejects.toThrow("uninstalled extension");
  await expect(
    loadEnvironment({ configFile, extensions: [extension, extension] }),
  ).rejects.toThrow("Duplicate or reserved extension");
  await expect(
    loadEnvironment({
      configFile,
      extensions: [
        extension,
        {
          runtime: {
            durable: defineExtension({
              name: "collision",
              tools: extension.runtime.durable.tools,
            }),
          },
        },
      ],
    }),
  ).rejects.toThrow("Duplicate tool");
});
it.each([
  { version: 1, value: { scope: "custom" }, owner: "someone-else" },
  { version: 0, value: { scope: "custom" } },
  { version: 1, value: { scope: "foreign" } },
])("rejects malformed or foreign private bindings %j", async (raw) => {
  const { configFile } = await fixture();
  const extension: InstalledExtension = {
    ...feature().extension,
    bind: () => raw,
  };
  await expect(
    loadEnvironment({
      configFile,
      extensions: [extension],
      policy: grant(extension),
    }),
  ).rejects.toThrow();
});
it("rejects read-only metadata for tools an extension does not own", async () => {
  const { configFile } = await fixture();
  await expect(
    loadEnvironment({
      configFile,
      extensions: [
        {
          runtime: {
            durable: defineExtension({ name: "foreign" }),
            readOnlyTools: ["read"],
          },
        },
      ],
    }),
  ).rejects.toThrow("not owned here");
});
it("rejects changed private scope on recovery before provisioning or service startup", async () => {
  const { root, configFile } = await fixture();
  const { extension } = feature();
  const config = await loadEnvironment({
    configFile,
    extensions: [extension],
    policy: grant(extension),
  });
  let ensuring = false;
  let provisions = 0;
  let reconciliations = 0;
  const environment: AgentEnvironment = {
    identity: "test:private-binding-recovery",
    cwd: "/workspace",
    ensure: async (_agent, _runtime, ctx) => {
      provisions++;
      ensuring = true;
      await new Promise<void>((_resolve, reject) => {
        if (ctx.abortSignal?.aborted) {
          reject(ctx.abortSignal.reason);
          return;
        }
        ctx.abortSignal?.addEventListener(
          "abort",
          () => reject(ctx.abortSignal?.reason),
          { once: true },
        );
      });
    },
    release: async () => {},
    reconcile: async () => {
      reconciliations++;
    },
    executionEnvironment: async () => undefined,
  };
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const path = join(root, "db.sqlite");
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    ...config,
    storage: await openNodeSqliteStorage(path),
    models,
    agent: { ...config.agent, environment },
  });
  try {
    await startTicket(core, { content: "Wait", title: "Pending" });
    await vi.waitFor(() => expect(ensuring).toBe(true));
    await core.close();
    provisions = 0;
    reconciliations = 0;
    const start = vi.fn<() => Promise<void>>(async () => {});
    await expect(
      openKaeno({
        database: new DatabaseSync(":memory:"),
        storage: await openNodeSqliteStorage(path),
        models,
        assistant: {
          model: { provider: "faux", modelId: "faux-1" },
          instructions: "Future",
          tools: [],
        },
        extensions: config.extensions.map((runtime) =>
          runtime === extension.runtime
            ? {
                ...runtime,
                validateBinding: () => {
                  throw new Error("Wrong configured private scope");
                },
                start,
              }
            : runtime,
        ),
        agent: { ...config.agent, environment },
      }),
    ).rejects.toThrow("Wrong configured private scope");
    expect(start).not.toHaveBeenCalled();
    expect(provisions).toBe(0);
    expect(reconciliations).toBe(0);
  } finally {
    await core.close();
  }
});
