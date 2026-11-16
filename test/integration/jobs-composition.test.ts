import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadEnvironment } from "../../src/host/composition/index.ts";
import {
  COMMAND_TOOLS,
  jobsExtension,
} from "../../src/extensions/jobs/index.ts";

it("worker role composition installs managed commands without granting execution to the router or provisioning a backend", async () => {
  const root = await mkdtemp(join(tmpdir(), "kaeno-jobs-composition-"));
  try {
    const configFile = join(root, "config.json");
    await writeFile(
      configFile,
      JSON.stringify({ sourceDirectory: "./sources" }),
    );
    const jobs = jobsExtension();
    const commands = { runtime: jobs };
    const config = await loadEnvironment({
      configFile,
      extensions: [commands],
      policy: (base) => ({
        assistant: base.assistant,
        worker: {
          available: [...base.worker.available, commands],
          defaults: [...base.worker.defaults, commands],
        },
      }),
    });
    expect(config.work.tools).toEqual(
      expect.arrayContaining([...COMMAND_TOOLS]),
    );
    expect(config.work.setup.tools).toEqual(
      expect.arrayContaining([...COMMAND_TOOLS]),
    );
    for (const tool of COMMAND_TOOLS) {
      expect(config.assistant.tools).not.toContain(tool);
    }
    expect(config.assistant.tools).not.toContain("bash");
    expect(config.work.environment).toBeUndefined();
    const withoutExecution = await loadEnvironment({ configFile });
    for (const tool of COMMAND_TOOLS) {
      expect(withoutExecution.work.setup.tools).not.toContain(tool);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
