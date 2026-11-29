import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";
import { EgressGateway, EndpointStore } from "../../src/host/egress/index.ts";

const run = promisify(execFile);
const AUTHORIZATION = `Basic ${Buffer.from("bot-kaeno:ghp_0123456789abcdef").toString("base64")}`;
const servers: Server[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function temporary(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "kaeno-git-"));
  directories.push(directory);
  return directory;
}

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP listener");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  return stdout.trim();
}

async function githubGit(root: string): Promise<string> {
  const backend = join(await git(root, "--exec-path"), "git-http-backend");
  return listen(
    createServer((req, res) => {
      if (req.headers.authorization !== AUTHORIZATION) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="GitHub"' });
        return res.end();
      }
      const url = new URL(req.url ?? "/", "http://github.test");
      const cgi = spawn(backend, [], {
        env: {
          GIT_PROJECT_ROOT: root,
          GIT_HTTP_EXPORT_ALL: "1",
          REMOTE_USER: "bot-kaeno",
          REQUEST_METHOD: req.method,
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          CONTENT_TYPE: req.headers["content-type"] ?? "",
          HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "",
        },
      });
      req.pipe(cgi.stdin);
      let head = Buffer.alloc(0);
      cgi.stdout.on("data", function headers(chunk: Buffer) {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf("\r\n\r\n");
        if (end === -1) {
          return;
        }
        cgi.stdout.off("data", headers);
        const fields = head
          .subarray(0, end)
          .toString()
          .split("\r\n")
          .map((line) => line.split(/:\s*/, 2));
        const status = fields.find(([name]) => name === "Status")?.[1];
        res.writeHead(
          status ? Number(status.split(" ")[0]) : 200,
          Object.fromEntries(fields.filter(([name]) => name !== "Status")),
        );
        res.write(head.subarray(end + 4));
        cgi.stdout.pipe(res);
      });
    }),
  );
}

it("clones and pushes with plain git through the github-git endpoint", async () => {
  const root = await temporary();
  const seed = await temporary();
  await git(root, "init", "--bare", "-b", "main", "owner/repo.git");
  await git(seed, "init", "-b", "main");
  await git(
    seed,
    "-c",
    "user.name=owner",
    "-c",
    "user.email=o@x",
    "commit",
    "--allow-empty",
    "-m",
    "seed",
  );
  await git(seed, "push", join(root, "owner/repo.git"), "main");

  const store = new EndpointStore(new DatabaseSync(":memory:"));
  store.put("github-git", {
    upstream: await githubGit(root),
    headers: { Authorization: AUTHORIZATION },
  });
  const gateway = new EgressGateway(store, "http://placeholder");
  const base = await listen(gateway.server);
  const egress = `${base}${gateway.urlFor("agent-1").slice("http://placeholder".length)}`;
  const sandbox = await temporary();

  await git(sandbox, "clone", `${egress}/github-git/owner/repo.git`, "repo");
  const checkout = join(sandbox, "repo");
  await git(checkout, "switch", "-c", "kaeno/change");
  await run("dd", [
    "if=/dev/urandom",
    `of=${join(checkout, "blob")}`,
    "bs=1024",
    "count=2048",
  ]);
  await git(checkout, "add", "blob");
  await git(
    checkout,
    "-c",
    "user.name=kaeno",
    "-c",
    "user.email=k@x",
    "commit",
    "-m",
    "change",
  );
  await git(checkout, "push", "origin", "kaeno/change");

  expect(
    await git(root, "--git-dir", "owner/repo.git", "rev-parse", "kaeno/change"),
  ).toBe(await git(checkout, "rev-parse", "HEAD"));
  expect(await git(checkout, "config", "remote.origin.url")).not.toContain(
    "ghp_",
  );
  await expect(
    git(
      sandbox,
      "clone",
      `${base}/forged.token/github-git/owner/repo.git`,
      "denied",
    ),
  ).rejects.toThrow();
});
