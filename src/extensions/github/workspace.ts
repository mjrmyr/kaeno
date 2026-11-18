import type { Context } from "@earendil-works/chord";
import { getOrThrow, type ExecutionEnv } from "@earendil-works/pi-durable/env";
import { commitSchema, MAX_BUNDLE_BYTES } from "./git.ts";

export async function workspaceGit(
  env: ExecutionEnv,
  path: string,
  args: readonly string[],
  context: Context,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  let output = "";
  const result = getOrThrow(
    await env.exec(
      [
        "git",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "commit.gpgsign=false",
        "-C",
        path,
        ...args,
      ],
      {
        env: {
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_NO_REPLACE_OBJECTS: "1",
          GIT_TERMINAL_PROMPT: "0",
          ...extraEnv,
        },
        timeout: 120_000,
        onOutput: (chunk, _context, info) => {
          if (info.stream === "stdout") {
            output += chunk;
            if (Buffer.byteLength(output) > 1024 * 1024) {
              throw new Error("Git output limit exceeded");
            }
          }
        },
      },
      context,
    ),
  );
  if (result.exitCode !== 0) {
    throw new Error(
      "GitHub workspace Git failed; inspect the checkout with your coding tools",
    );
  }
  return output.trim();
}

const BOT_IDENTITY = { name: "kaeno", email: "bot@kaeno.io" };

export async function installCheckout(
  env: ExecutionEnv,
  path: string,
  remote: string,
  bundle: Uint8Array,
  branch: string,
  context: Context,
): Promise<void> {
  const staging = `${path}.preparing`;
  getOrThrow(
    await env.remove(staging, { recursive: true, force: true }, context),
  );
  getOrThrow(await env.createDir(staging, { recursive: true }, context));
  for (const args of [
    ["init", "--quiet"],
    ["config", "user.name", BOT_IDENTITY.name],
    ["config", "user.email", BOT_IDENTITY.email],
    ["remote", "add", "origin", remote],
  ]) {
    await workspaceGit(env, staging, args, context);
  }
  await importBranches(env, staging, bundle, context);
  await workspaceGit(
    env,
    staging,
    ["switch", "--quiet", "-c", branch, `origin/${branch}`],
    context,
  );
  getOrThrow(await env.renameFile(staging, path, context));
}

export async function importBranches(
  env: ExecutionEnv,
  path: string,
  bundle: Uint8Array,
  context: Context,
): Promise<void> {
  const bundlePath = getOrThrow(
    await env.createTempFile({ prefix: "kaeno-github-fetch-" }, context),
  );
  try {
    getOrThrow(await env.writeFile(bundlePath, bundle, context));
    await workspaceGit(
      env,
      path,
      [
        "fetch",
        "--quiet",
        "--no-tags",
        "--",
        bundlePath,
        "+refs/heads/*:refs/remotes/origin/*",
      ],
      context,
    );
  } finally {
    getOrThrow(await env.remove(bundlePath, { force: true }, context));
  }
}

export async function exportBranch(
  env: ExecutionEnv,
  path: string,
  branch: string,
  context: Context,
): Promise<{ sha: string; bundle: Uint8Array }> {
  const sha = commitSchema.parse(
    await workspaceGit(
      env,
      path,
      ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`],
      context,
    ),
  );
  const bundlePath = getOrThrow(
    await env.createTempFile({ prefix: "kaeno-github-bundle-" }, context),
  );
  try {
    await workspaceGit(
      env,
      path,
      ["bundle", "create", "--quiet", bundlePath, `refs/heads/${branch}`],
      context,
    );
    const reader = getOrThrow(
      await env.openBinaryReader(bundlePath, { noFollow: true }, context),
    );
    try {
      const info = getOrThrow(await reader.info(context));
      if (info.size > MAX_BUNDLE_BYTES) {
        throw new Error("GitHub push exceeds the 100 MiB bundle limit");
      }
      return {
        sha,
        bundle: getOrThrow(await reader.read(0, info.size, context)),
      };
    } finally {
      await reader.close(context);
    }
  } finally {
    getOrThrow(await env.remove(bundlePath, { force: true }, context));
  }
}
