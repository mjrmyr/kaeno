import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, vi } from "vitest";

async function bootHost(
  token: string | undefined,
  failure: "configuration" | "listener" | undefined,
) {
  const root = await mkdtemp(join(tmpdir(), "kaeno-application-"));
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  const hooks = createServer();
  hooks.listen(0, "127.0.0.1");
  await once(hooks, "listening");
  const hooksAddress = hooks.address();
  if (
    !address ||
    typeof address === "string" ||
    !hooksAddress ||
    typeof hooksAddress === "string"
  ) {
    throw new Error("Expected TCP address");
  }
  await new Promise<void>((done) => reservation.close(() => done()));
  await new Promise<void>((done) => hooks.close(() => done()));
  const temporaryDirectory = join(root, "tmp");
  await mkdir(temporaryDirectory);
  const configFile = join(root, "config.json");
  await writeFile(
    configFile,
    JSON.stringify({
      sourceDirectory: "./sources",
    }),
  );
  await writeFile(join(root, "docker.json"), "{}");
  await writeFile(join(root, "homelab.secret"), "s".repeat(40));
  await writeFile(
    join(root, "webhooks.json"),
    JSON.stringify({
      port: failure === "listener" ? address.port : hooksAddress.port,
      sources: [
        {
          name: "homelab",
          secretFile: "homelab.secret",
          trust: "all",
        },
      ],
    }),
  );
  const child = spawn(process.execPath, [resolve("src/host/main.ts")], {
    env: {
      ...process.env,
      HOME: root,
      TMPDIR: temporaryDirectory,
      KAENO_CONFIG: configFile,
      KAENO_DATA_DIR: join(root, "data"),
      KAENO_AUTH_FILE: join(root, "auth.json"),
      KAENO_AUTH_SEED_FILE: undefined,
      KAENO_TOKEN: token,
      KAENO_WEBHOOKS_CONFIG: join(root, "webhooks.json"),
      PORT: failure === "configuration" ? "0" : String(address.port),
    },
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 12000,
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    output += String(chunk);
  });
  const exited = once(child, "close");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    if (failure) {
      const [code, signal] = await exited;
      expect({ code, signal }).toEqual({ code: 1, signal: null });
      if (failure === "listener") {
        expect(output).toContain(`kaeno listening on :${address.port}`);
        expect(output).toContain("EADDRINUSE");
      } else {
        expect(output).toContain("Too small: expected number to be >=1");
        expect(output).not.toContain("kaeno listening");
      }
      return await readdir(temporaryDirectory);
    }
    await vi.waitFor(
      async () => {
        if (child.exitCode !== null) {
          throw new Error(output);
        }
        expect((await fetch(`${base}/healthz`)).status).toBe(200);
      },
      { timeout: 10000, interval: 50 },
    );
    expect(
      (
        await fetch(`http://127.0.0.1:${hooksAddress.port}/hooks/homelab`, {
          method: "POST",
          body: "{}",
        })
      ).status,
    ).toBe(401);
    const headers = token ? { authorization: `Bearer ${token}` } : undefined;
    const providers = await fetch(`${base}/v1/providers`, { headers });
    expect(providers.status).toBe(200);
    expect(await providers.json()).toContainEqual(
      expect.objectContaining({ id: "openai", stored: null }),
    );
    const response = await fetch(`${base}/v1/tickets`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
    if (token) {
      expect((await fetch(`${base}/v1/tickets`)).status).toBe(401);
      expect(
        (
          await fetch(`${base}/v1/tickets`, {
            headers: { authorization: `Bearer ${token}x` },
          })
        ).status,
      ).toBe(401);
    }
    expect(
      await (await fetch(`${base}/v1/memory`, { headers })).json(),
    ).toEqual({
      items: [],
      revision: 0,
    });
    child.kill("SIGTERM");
    const [code, signal] = await exited;
    expect({ code, signal }).toEqual({ code: 0, signal: null });
    expect(
      (await readdir(join(root, "data"))).filter((name) =>
        name.endsWith(".sqlite"),
      ),
    ).toEqual(["durable.sqlite", "kaeno.sqlite"]);
    return await readdir(temporaryDirectory);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    await exited;
    await rm(root, { recursive: true, force: true });
  }
}

it.each([undefined, "", "short"])(
  "boots and shuts down cleanly with KAENO_TOKEN=%j",
  async (token) => expect(await bootHost(token, undefined)).toEqual([]),
  15000,
);

it.each(["configuration", "listener"] as const)(
  "cleans up host resources after a %s failure",
  async (failure) => expect(await bootHost(undefined, failure)).toEqual([]),
  15000,
);
