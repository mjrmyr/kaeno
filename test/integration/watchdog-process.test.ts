import { createServer, type Server } from "node:http";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { WatchdogStore } from "../../src/extensions/watchdog/index.ts";
async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("No address");
  }
  return `http://127.0.0.1:${address.port}`;
}
it("real independent process survives healthy main becoming 503 and records independent sink receipt across reopen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "watchdog-process-"));
  const path = join(directory, "watchdog.sqlite");
  let healthy = true;
  let reads = 0;
  const notices: unknown[] = [];
  const main = createServer((_request, response) => {
    reads++;
    if (!healthy) {
      response.writeHead(503).end("{}");
      return;
    }
    response.end(
      JSON.stringify({
        version: 1,
        observedAt: Date.now(),
        watermark: 0,
        coverage: "journal-since-cutover",
        nextCursor: null,
        works: [],
      }),
    );
  });
  const sink = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.from(chunk));
    }
    notices.push(JSON.parse(Buffer.concat(chunks).toString()));
    response.end("{}");
  });
  const child = spawn(process.execPath, ["src/host/watchdog.ts"], {
    cwd: process.cwd(),
    env: {
      PATH: process.env.PATH,
      KAENO_SUPERVISION_TOKEN: "s".repeat(40),
      KAENO_WATCHDOG_MAIN_URL: await listen(main),
      KAENO_WATCHDOG_SINK_URL: await listen(sink),
      KAENO_WATCHDOG_DB: path,
      KAENO_WATCHDOG_INTERVAL_MS: "100",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  child.stderr.on("data", (chunk) => {
    errors += String(chunk);
  });
  async function until(check: () => boolean) {
    const end = Date.now() + 10_000;
    while (!check()) {
      if (Date.now() > end || child.exitCode !== null) {
        throw new Error(`Watchdog smoke timeout/exit: ${errors}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    await until(() => reads >= 2);
    expect(notices).toHaveLength(0);
    healthy = false;
    await until(() => notices.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 150));
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    let db = new DatabaseSync(path);
    expect(new WatchdogStore(db).list()[0]).toMatchObject({
      key: "main-unreachable",
      notification: "delivered",
    });
    db.close();
    db = new DatabaseSync(path);
    expect(new WatchdogStore(db).list()[0].notifiedAt).not.toBeNull();
    db.close();
    expect(notices).toHaveLength(1);
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
    await Promise.all([
      new Promise((resolve) => main.close(resolve)),
      new Promise((resolve) => sink.close(resolve)),
    ]);
    await rm(directory, { recursive: true, force: true });
  }
});
