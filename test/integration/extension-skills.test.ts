import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  defineExtension,
  defineTool,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { afterEach, expect, it, vi } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  SkillCatalog,
  type BoundSkill,
} from "../../src/extensions/skills/index.ts";
import {
  loadEnvironment,
  type InstalledExtension,
  type LoadEnvironmentOptions,
} from "../../src/host/composition/index.ts";
import { ask } from "../mocks/router.ts";

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "kaeno-extension-skills-"));
  roots.push(root);
  const configFile = join(root, "config.json");
  await writeFile(configFile, JSON.stringify({ defaultModel: "faux/faux-1" }));
  return configFile;
}
function skill(id: string): BoundSkill {
  return {
    id,
    description: "How to use the extension",
    disableModelInvocation: false,
    treeHash: "a".repeat(64),
    documents: { "SKILL.md": "EXTENSION GUIDANCE" },
  };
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

it("loads a skills-only extension alongside core guidance without granting extension tools", async () => {
  const configFile = await fixture();
  const extension: InstalledExtension = {
    runtime: { durable: defineExtension({ name: "guides" }) },
    skills: new SkillCatalog([
      skill("guides:guide"),
      skill("guides:reference"),
    ]),
  };
  const config = await loadEnvironment({
    configFile,
    extensions: [extension],
    policy: grant(extension),
  });
  expect(config.assistant.bindings).toContainEqual(
    expect.objectContaining({
      owner: "kaeno-skills",
      value: {
        skills: [
          expect.objectContaining({ id: "kaeno:egress" }),
          expect.objectContaining({ id: "guides:guide" }),
          expect.objectContaining({ id: "guides:reference" }),
        ],
      },
    }),
  );
  expect(config.agent.setup.bindings).toContainEqual(
    expect.objectContaining({
      owner: "kaeno-skills",
      value: {
        skills: [
          expect.objectContaining({ id: "guides:guide" }),
          expect.objectContaining({ id: "guides:reference" }),
        ],
      },
    }),
  );
  const baseline = await loadEnvironment({ configFile });
  expect(config.assistant.tools).toEqual(baseline.assistant.tools);
  expect(config.agent.setup.tools).toEqual(baseline.agent.setup.tools);
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  let observed = "";
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("read_skill", { skill: "guides:guide" })],
      { stopReason: "toolUse" },
    ),
    async (request) => {
      observed = JSON.stringify(request.messages);
      return fauxAssistantMessage("Read extension guidance");
    },
  ]);
  const core = await openKaeno({
    database: new DatabaseSync(":memory:"),
    ...config,
    storage: new MemoryStorage(),
    models,
  });
  try {
    expect(await ask(core, "Read the extension's guide")).toBe(
      "Read extension guidance",
    );
    expect(observed).toContain("EXTENSION GUIDANCE");
  } finally {
    await core.close();
  }
});
it("does not assign an installed extension's skills without a policy grant", async () => {
  const configFile = await fixture();
  const extension: InstalledExtension = {
    runtime: { durable: defineExtension({ name: "guides" }) },
    skills: new SkillCatalog([skill("guides:guide")]),
  };
  const baseline = await loadEnvironment({ configFile });
  const config = await loadEnvironment({ configFile, extensions: [extension] });
  expect(config.assistant.bindings).toEqual(baseline.assistant.bindings);
  expect(config.agent.setup.bindings).toEqual(baseline.agent.setup.bindings);
});
it.each(["tools", "skills", "both"])(
  "binds only the selected %s from an extension that provides both",
  async (selection) => {
    const configFile = await fixture();
    const bind = vi.fn<NonNullable<InstalledExtension["bind"]>>(() => ({
      version: 1,
      value: {},
    }));
    const extension: InstalledExtension = {
      runtime: {
        durable: defineExtension({
          name: "workspace",
          tools: [
            defineTool({
              name: "inspect_workspace",
              description: "Inspect workspace",
              parameters: Type.Object({}),
              execute: async () => ({}),
            }),
          ],
        }),
        validateBinding() {},
      },
      skills: new SkillCatalog([skill("workspace:guide")]),
      bind,
    };
    const tools = selection === "skills" ? [] : ["inspect_workspace"];
    const skills = selection === "tools" ? [] : ["workspace:guide"];
    const config = await loadEnvironment({
      configFile,
      extensions: [extension],
      policy: (base) => ({
        assistant: base.assistant,
        agent: {
          available: [...base.agent.available, extension],
          defaults: [{ tools, skills }],
        },
      }),
    });
    expect(config.agent.setup.tools).toEqual(tools);
    expect(bind).toHaveBeenCalledExactlyOnceWith({ tools, skills });
    const binding = config.agent.setup.bindings?.find(
      (binding) => binding.owner === "kaeno-skills",
    );
    if (skills.length === 0) {
      expect(binding).toBeUndefined();
    } else {
      expect(binding?.value).toEqual({ skills: [skill("workspace:guide")] });
    }
    expect(config.assistant.tools).not.toContain("inspect_workspace");
  },
);
it("rejects extension skills selected outside role availability", async () => {
  const configFile = await fixture();
  const extension: InstalledExtension = {
    runtime: { durable: defineExtension({ name: "guides" }) },
    skills: new SkillCatalog([skill("guides:guide"), skill("guides:private")]),
  };
  await expect(
    loadEnvironment({
      configFile,
      extensions: [extension],
      policy: (base) => ({
        ...base,
        assistant: {
          available: [{ skills: ["guides:guide"] }],
          defaults: [{ skills: ["guides:*"] }],
        },
      }),
    }),
  ).rejects.toThrow('skill "guides:private" is outside policy availability');
});
it.each(["guides:guide", "kaeno:egress"])(
  "rejects duplicate skill ownership: %s",
  async (id) => {
    const configFile = await fixture();
    const extensions: InstalledExtension[] = [
      {
        runtime: { durable: defineExtension({ name: "guides" }) },
        skills: new SkillCatalog([skill("guides:guide")]),
      },
      {
        runtime: { durable: defineExtension({ name: "collision" }) },
        skills: new SkillCatalog([skill(id)]),
      },
    ];
    await expect(loadEnvironment({ configFile, extensions })).rejects.toThrow(
      `duplicate skill ${id}`,
    );
  },
);
