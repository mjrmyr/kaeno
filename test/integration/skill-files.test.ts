import { DatabaseSync } from "node:sqlite";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openKaeno } from "../../src/core/application/index.ts";
import {
  SandboxWorkEnvironment,
  type SandboxProvider,
} from "../../src/extensions/execution/index.ts";
import {
  boundSkillFiles,
  inspectSkill,
  SkillCatalog,
  skillBinder,
  skillsExtension,
} from "../../src/extensions/skills/index.ts";
import {
  receive,
  replies,
  ROUTER_ASSISTANT_TOOLS,
  sinceLastAnswer,
  until,
} from "../mocks/router.ts";

it("installs every file of the worker's bound skills into its sandbox, replacing earlier ones", async () => {
  const root = await mkdtemp(join(tmpdir(), "kaeno-skill-files-"));
  const source = join(root, "source");
  const installed = join(root, "sandbox/skills");
  await mkdir(join(source, "scripts"), { recursive: true });
  await writeFile(
    join(source, "SKILL.md"),
    "---\nname: tool\ndescription: Runs a tool\n---\nRun scripts/run.sh.",
  );
  await writeFile(join(source, "scripts/run.sh"), "#!/bin/sh\necho ok\n", {
    mode: 0o755,
  });
  await writeFile(join(source, "scripts/data.bin"), Buffer.from([0, 1, 2]));
  await mkdir(join(installed, "local/removed"), { recursive: true });
  await writeFile(join(installed, "local/removed/SKILL.md"), "stale");
  const inspected = await inspectSkill(source);
  const binding = skillBinder(
    new SkillCatalog([
      {
        id: "local:tool",
        description: inspected.metadata.description,
        disableModelInvocation: false,
        treeHash: inspected.treeHash,
        documents: inspected.documents,
        assets: inspected.assets,
      },
    ]),
  )(["local:tool"]);

  const faux = fauxProvider({ provider: "openai" });
  const models = createModels();
  models.setProvider(faux.provider);
  faux.setResponses(
    Array.from({ length: 10 }, () => async (request) => {
      if (getCurrentSystemPrompt(request.messages).includes("Kaeno WORK")) {
        return fauxAssistantMessage("Done.");
      }
      const batch = sinceLastAnswer(request);
      const report = /<report ticket=\\"(k[0-9]+)\\"/.exec(batch);
      if (report) {
        return fauxAssistantMessage(
          [fauxToolCall("reply", { to: report[1], text: "REPORTED" })],
          { stopReason: "toolUse" },
        );
      }
      const trigger = /<trigger id=\\"(t[0-9]+)\\"/.exec(batch);
      if (trigger) {
        return fauxAssistantMessage(
          [
            fauxToolCall("route", {
              items: [
                {
                  trigger: trigger[1],
                  kind: "accept",
                  title: "Use the tool",
                  ack: "STARTED",
                },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      return fauxAssistantMessage("ok");
    }),
  );
  const sandbox: SandboxProvider = {
    identity: "test:sandbox",
    ensure: async () => {},
    executionEnvironment: async () => new NodeExecutionEnv({ cwd: root }),
    stop: async () => {},
    remove: async () => {},
    reconcile: async () => {},
  };
  const core = await openKaeno({
    history: new DatabaseSync(":memory:"),
    storage: new MemoryStorage(),
    models,
    assistant: {
      model: { provider: "openai", modelId: "faux-1" },
      instructions: "Delegate the requested task.",
      tools: [...ROUTER_ASSISTANT_TOOLS],
    },
    extensions: [skillsExtension()],
    work: {
      setup: {
        model: { provider: "openai", modelId: "faux-1" },
        instructions: "Use the tool.",
        tools: [],
        ...(binding ? { bindings: [binding] } : {}),
      },
      tools: [],
      environment: new SandboxWorkEnvironment({
        sandbox,
        image: "sandbox:test",
        limits: { cpus: 1, memoryBytes: 268435456 },
        skillFiles: { directory: installed, list: boundSkillFiles },
      }),
    },
  });
  try {
    await receive(core, "use the tool", { thread: "skills" });
    await until(
      async () =>
        (await replies(core, "skills")).some(
          (reply) => reply.text === "REPORTED",
        ),
      "the work report",
    );
    const tool = join(installed, "local/tool");
    expect(await readFile(join(tool, "SKILL.md"), "utf8")).toContain(
      "Run scripts/run.sh.",
    );
    expect(await readFile(join(tool, "scripts/data.bin"))).toEqual(
      Buffer.from([0, 1, 2]),
    );
    expect((await stat(join(tool, "scripts/run.sh"))).mode & 0o111).not.toBe(0);
    expect((await stat(join(tool, "SKILL.md"))).mode & 0o111).toBe(0);
    await expect(stat(join(installed, "local/removed"))).rejects.toThrow();
  } finally {
    await core.close();
    await rm(root, { recursive: true, force: true });
  }
});
