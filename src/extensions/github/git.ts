import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execute = promisify(execFile);
export const MAX_BUNDLE_BYTES = 100 * 1024 * 1024;
export const commitSchema = z.string().regex(/^[a-f0-9]{40}$/);

export interface RepositoryTransport {
  fetch(
    remote: string,
    branches: readonly string[],
    token: string,
    signal?: AbortSignal,
  ): Promise<{ bundle: Uint8Array; heads: Record<string, string> }>;
  push(
    remote: string,
    branch: string,
    bundle: Uint8Array,
    sha: string,
    token: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

export class HostGit implements RepositoryTransport {
  private async git(
    directory: string,
    args: readonly string[],
    token: string,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      const result = await execute("git", ["-C", directory, ...args], {
        signal,
        timeout: 120_000,
        maxBuffer: 1024 * 1024,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_REPLACE_OBJECTS: "1",
          GIT_CONFIG_COUNT: "4",
          GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
          GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
          GIT_CONFIG_KEY_1: "core.hooksPath",
          GIT_CONFIG_VALUE_1: "/dev/null",
          GIT_CONFIG_KEY_2: "http.followRedirects",
          GIT_CONFIG_VALUE_2: "false",
          GIT_CONFIG_KEY_3: "credential.helper",
          GIT_CONFIG_VALUE_3: "",
        },
      });
      return result.stdout.trim();
    } catch {
      signal?.throwIfAborted();
      throw new Error(
        "GitHub Git operation failed; check access, Git availability, and remote branch state",
      );
    }
  }

  private async temporary<Result>(
    run: (directory: string) => Promise<Result>,
  ): Promise<Result> {
    const directory = await mkdtemp(join(tmpdir(), "kaeno-github-"));
    try {
      await this.git(directory, ["init", "--bare", "--quiet"], "");
      return await run(directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async fetch(
    remote: string,
    branches: readonly string[],
    token: string,
    signal?: AbortSignal,
  ): Promise<{ bundle: Uint8Array; heads: Record<string, string> }> {
    return this.temporary(async (directory) => {
      const refs = branches.map((branch) => `refs/heads/${branch}`);
      await this.git(
        directory,
        [
          "fetch",
          "--no-tags",
          "--",
          remote,
          ...refs.map((ref) => `+${ref}:${ref}`),
        ],
        token,
        signal,
      );
      const heads: Record<string, string> = {};
      for (const branch of branches) {
        heads[branch] = commitSchema.parse(
          await this.git(
            directory,
            ["rev-parse", `refs/heads/${branch}^{commit}`],
            "",
            signal,
          ),
        );
      }
      const path = join(directory, "fetch.bundle");
      await this.git(
        directory,
        ["bundle", "create", path, ...refs],
        "",
        signal,
      );
      if ((await stat(path)).size > MAX_BUNDLE_BYTES) {
        throw new Error("GitHub fetch exceeds the 100 MiB bundle limit");
      }
      return { bundle: await readFile(path), heads };
    });
  }

  async push(
    remote: string,
    branch: string,
    bundle: Uint8Array,
    sha: string,
    token: string,
    signal?: AbortSignal,
  ): Promise<void> {
    commitSchema.parse(sha);
    if (bundle.byteLength > MAX_BUNDLE_BYTES) {
      throw new Error("GitHub push exceeds the 100 MiB bundle limit");
    }
    await this.temporary(async (directory) => {
      const ref = `refs/heads/${branch}`;
      await this.git(directory, ["check-ref-format", ref], "", signal);
      const path = join(directory, "push.bundle");
      await writeFile(path, bundle);
      await this.git(
        directory,
        ["fetch", "--no-tags", path, `${ref}:${ref}`],
        "",
        signal,
      );
      const received = await this.git(
        directory,
        ["rev-parse", `${ref}^{commit}`],
        "",
        signal,
      );
      if (received !== sha) {
        throw new Error(
          "GitHub: pushed bundle does not match the local branch",
        );
      }
      try {
        await this.git(
          directory,
          ["push", "--", remote, `${sha}:${ref}`],
          token,
          signal,
        );
      } catch (error) {
        signal?.throwIfAborted();
        throw new Error(
          "GitHub: push rejected; github_fetch the branch, merge or rebase onto it, then push again",
          { cause: error },
        );
      }
    });
  }
}
