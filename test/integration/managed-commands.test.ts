import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  EnvironmentServer,
  RemoteExecutionEnv,
  ManagedCommandRunner,
  ManagedCommandRejection,
  type JobIdentity,
  type ManagedCommands,
} from "../../src/extensions/execution/index.ts";
const runners: ManagedCommandRunner[] = [];
afterEach(async () => {
  for (const runner of runners.splice(0)) {
    await runner.close();
  }
});
function runner(
  options?: ConstructorParameters<typeof ManagedCommandRunner>[0],
) {
  const commands = new ManagedCommandRunner({ graceMs: 50, ...options });
  runners.push(commands);
  return commands;
}
async function identity(
  commands: ManagedCommands,
  id = "j1",
): Promise<JobIdentity> {
  return {
    id,
    workId: 1,
    conversationId: 2,
    environmentIncarnation: (await commands.capabilities())
      .environmentIncarnation,
  };
}
function spec(command: string) {
  return { command, cwd: process.cwd(), deadline: Date.now() + 10_000 };
}
async function finished(commands: ManagedCommands, id: JobIdentity) {
  await expect
    .poll(async () => (await commands.inspect(id)).status.state, {
      timeout: 5000,
    })
    .not.toMatch(/^(running|stopping)$/);
  return commands.inspect(id);
}
it("accepts promptly, deduplicates frozen identity/spec and never replays across generations", async () => {
  const commands = runner();
  const id = await identity(commands);
  const commandSpec = spec("sleep 10");
  const before = Date.now();
  expect((await commands.start(id, commandSpec)).state).toBe("running");
  expect(Date.now() - before).toBeLessThan(1000);
  expect(await commands.start(id, commandSpec)).toEqual(
    (await commands.inspect(id)).status,
  );
  await expect(
    commands.start(id, { ...commandSpec, command: "echo changed" }),
  ).rejects.toThrow("immutable");
  await expect(commands.inspect({ ...id, workId: 9 })).rejects.toThrow(
    "identity",
  );
  await expect(runner().start(id, commandSpec)).rejects.toThrow("generation");
  await commands.stop(id);
  expect((await finished(commands, id)).status.state).toBe("cancelled");
  expect((await commands.start(id, commandSpec)).state).toBe("cancelled");
});
it("captures exit status and bounded UTF8 output with job-bound paginated cursors", async () => {
  const commands = runner();
  const id = await identity(commands);
  const initial = commands.output.bind(commands); // output before admission is rejected
  await expect(initial(id)).rejects.toThrow("identity");
  await commands.start(id, {
    ...spec(
      "sleep .1; node -e 'process.stdout.write(\"€\".repeat(30000))'; exit 7",
    ),
    maxOutputBytes: 40000,
  });
  const cursor = (await commands.output(id)).cursor;
  const snapshot = await finished(commands, id);
  expect(snapshot.status).toMatchObject({ state: "exited", exitCode: 7 });
  let page = await commands.output(id, cursor);
  expect(page.truncated).toBe(true);
  let text = page.text;
  while (page.hasMore) {
    page = await commands.output(id, page.cursor);
    text += page.text;
  }
  expect(text).not.toContain("�");
  expect(text).toMatch(/^€+$/);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(40000);
  const other = await identity(commands, "other");
  await commands.start(other, spec("true"));
  await expect(commands.output(other, page.cursor)).rejects.toThrow("cursor");
  await finished(commands, other);
});
it("kills TERM-resistant descendants, not just the shell, and enforces deadlines", async () => {
  const root = await mkdtemp(join(tmpdir(), "managed-group-"));
  try {
    const commands = runner({ graceMs: 100 });
    const id = await identity(commands);
    const witness = join(root, "witness");
    await commands.start(
      id,
      spec(
        `node -e 'process.on("SIGTERM",()=>{}); setInterval(()=>require("fs").appendFileSync(${JSON.stringify(witness)},"x"),10)'`,
      ),
    );
    await expect
      .poll(async () => readFile(witness, "utf8").catch(() => ""))
      .not.toBe("");
    expect((await commands.stop(id)).state).toBe("stopping");
    expect((await commands.stop(id)).state).toBe("stopping");
    expect((await finished(commands, id)).status.state).toBe("cancelled");
    const final = await readFile(witness, "utf8");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await readFile(witness, "utf8")).toBe(final);
    const timeout = await identity(commands, "deadline");
    await commands.start(timeout, {
      ...spec("sleep 10"),
      deadline: Date.now() + 150,
    });
    expect((await finished(commands, timeout)).status.state).toBe("cancelled");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("fails closed for concurrency, expired deadlines and ledger capacity", async () => {
  const commands = runner({ maxConcurrent: 1, maxJobs: 1 });
  const id = await identity(commands);
  expect(
    await commands.start(id, { ...spec("true"), deadline: Date.now() - 1 }),
  ).toMatchObject({
    state: "cancelled",
    reason: "Invalid managed command deadline",
  });
  const second = runner({ maxJobs: 1 });
  const secondId = await identity(second);
  await second.start(secondId, spec("sleep 10"));
  await expect(
    second.start(await identity(second, "j2"), spec("true")),
  ).rejects.toMatchObject({ message: /capacity/, notAdmitted: true });
  const concurrentRunner = runner({ maxConcurrent: 1 });
  await concurrentRunner.start(
    await identity(concurrentRunner),
    spec("sleep 10"),
  );
  const rejectedId = await identity(concurrentRunner, "j2");
  const rejectedSpec = spec("true");
  expect(await concurrentRunner.start(rejectedId, rejectedSpec)).toMatchObject({
    state: "cancelled",
    reason: "Managed command concurrency limit reached",
  });
  expect((await concurrentRunner.start(rejectedId, rejectedSpec)).state).toBe(
    "cancelled",
  );
});
it("transports authenticated managed operations independently of disconnected requests and client IDs", async () => {
  const envd = new EnvironmentServer(
    "secret",
    (cwd) => new NodeExecutionEnv({ cwd }),
  );
  await new Promise<void>((resolve) =>
    envd.server.listen(0, "127.0.0.1", resolve),
  );
  const address = envd.server.address();
  if (!address || typeof address === "string") {
    throw new Error("No address");
  }
  const url = `http://127.0.0.1:${address.port}`;
  try {
    expect(
      (await fetch(url + "/commands", { method: "POST", body: "{}" })).status,
    ).toBe(401);
    const remote = new RemoteExecutionEnv(
      url,
      "secret",
      "env",
      process.cwd(),
      fetch,
    );
    const id = await identity(remote.managedCommands);
    await expect(
      remote.managedCommands.start(
        { ...id, environmentIncarnation: "lost" },
        spec("true"),
      ),
    ).rejects.toSatisfy(
      (error) => error instanceof ManagedCommandRejection && !error.notAdmitted,
    );
    const commandSpec = spec("sleep .2; printf survived");
    const response = await fetch(url + "/commands", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({
        method: "start",
        identity: id,
        spec: commandSpec,
      }),
    });
    await response.body?.cancel();
    const replacement = new RemoteExecutionEnv(
      url,
      "secret",
      "env",
      process.cwd(),
      fetch,
    );
    expect(
      (await replacement.managedCommands.start(id, commandSpec)).state,
    ).toMatch(/running|exited/);
    expect((await finished(replacement.managedCommands, id)).status.state).toBe(
      "exited",
    );
    expect((await remote.managedCommands.output(id)).text).toBe("survived");
    const invalid = await fetch(url + "/commands", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
      body: JSON.stringify({ method: "exec", command: "true" }),
    });
    expect(await invalid.text()).toContain('"err"');
    await envd.managedCommands.close();
    await expect(
      remote.managedCommands.start(
        await identity(remote.managedCommands, "j2"),
        spec("true"),
      ),
    ).rejects.toSatisfy(
      (error) => error instanceof ManagedCommandRejection && error.notAdmitted,
    );
  } finally {
    await envd.managedCommands.close();
    await new Promise<void>((resolve, reject) =>
      envd.server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

it("tombstones stop-before-start and leaves no command side effects", async () => {
  const commands = runner();
  const id = await identity(commands);
  expect((await commands.stop(id)).state).toBe("cancelled");
  expect((await commands.start(id, spec("exit 99"))).state).toBe("cancelled");
  expect((await commands.inspect(id)).processAlive).toBe(false);
  await expect(commands.stop({ ...id, conversationId: 99 })).rejects.toThrow(
    "identity",
  );
});

it("terminates its process group when the owning daemon abruptly disappears", async () => {
  const root = await mkdtemp(join(tmpdir(), "managed-owner-loss-"));
  const witness = join(root, "witness");
  const command = `node -e 'process.on("SIGTERM",()=>{});setInterval(()=>require("fs").appendFileSync(${JSON.stringify(witness)},"x"),10)'`;
  const source = `import {ManagedCommandRunner} from ${JSON.stringify(new URL("../../src/extensions/execution/managed-commands.ts", import.meta.url).href)};
    const runner = new ManagedCommandRunner();
    const identity = {id:"loss",workId:1,conversationId:1,environmentIncarnation:runner.environmentIncarnation};
    await runner.start(identity,${JSON.stringify({ ...spec(command), deadline: Date.now() + 20000 })});
    console.log("ready");`;
  const daemon = spawn(
    process.execPath,
    ["--input-type=module", "-e", source],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    await expect
      .poll(async () => readFile(witness, "utf8").catch(() => ""), {
        timeout: 5000,
      })
      .not.toBe("");
    daemon.kill("SIGKILL");
    await new Promise<void>((resolve) => daemon.once("close", () => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const final = await readFile(witness, "utf8");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await readFile(witness, "utf8")).toBe(final);
  } finally {
    daemon.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  }
});

it("kills descendants when supervisor terminal reporting loses its daemon pipe", async () => {
  const root = await mkdtemp(join(tmpdir(), "managed-pipe-loss-"));
  const witness = join(root, "witness");
  const preload = join(root, "pipe-fault.cjs");
  // Inject EPIPE only in the supervisor (its argv includes parent PID + duration),
  // not in the daemon or command. This deterministically hits the reporting race.
  await writeFile(
    preload,
    `
    if (process.argv.length >= 4 && /^\\d+$/.test(process.argv[2])) {
      const fs = require('node:fs');
      const write = fs.writeSync;
      fs.writeSync = (fd, ...args) => {
        if (fd === 3) { const error = new Error('injected closed daemon pipe'); error.code = 'EPIPE'; throw error; }
        return write(fd, ...args);
      };
    }
  `,
  );
  const command = `node -e 'const fs=require("fs");setInterval(()=>fs.appendFileSync(${JSON.stringify(witness)},"x"),10);setTimeout(()=>process.exit(0),2000)' & sleep 0.3`;
  const source = `import {ManagedCommandRunner} from ${JSON.stringify(new URL("../../src/extensions/execution/managed-commands.ts", import.meta.url).href)};
    const runner = new ManagedCommandRunner();
    const identity = {id:"pipe-loss",workId:1,conversationId:1,environmentIncarnation:runner.environmentIncarnation};
    await runner.start(identity,${JSON.stringify({ ...spec(command), deadline: Date.now() + 20000 })});
    while ((await runner.inspect(identity)).processAlive) await new Promise(resolve => setTimeout(resolve,10));
    console.log("supervisor-ended");
    await runner.close();`;
  const daemon = spawn(
    process.execPath,
    ["--input-type=module", "-e", source],
    {
      env: { ...process.env, NODE_OPTIONS: `--require=${preload}` },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  daemon.stdout.on("data", (data: Buffer) => {
    output += data.toString();
  });
  try {
    await expect
      .poll(async () => readFile(witness, "utf8").catch(() => ""), {
        timeout: 5000,
      })
      .not.toBe("");
    await expect
      .poll(() => output, { timeout: 5000 })
      .toContain("supervisor-ended");
    const final = await readFile(witness, "utf8");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await readFile(witness, "utf8")).toBe(final);
  } finally {
    if (daemon.exitCode === null && daemon.signalCode === null) {
      daemon.kill("SIGKILL");
      await new Promise<void>((resolve) =>
        daemon.once("close", () => resolve()),
      );
    }
    // Command's own two-second lifetime bounds cleanup even if the regression recurs.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await rm(root, { recursive: true, force: true });
  }
});
