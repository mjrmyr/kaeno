import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "./manifest.ts";

export interface SkillPackage {
  readonly source: string;
  readonly directory: string;
  readonly manifest: string;
}

const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_PACKAGES = 512;

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readManifestBytes(path: string): Promise<Buffer | undefined> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
  if (!info.isFile()) {
    throw new Error(`${path}: must be a regular file, not a link`);
  }
  if (info.size > MAX_MANIFEST_BYTES) {
    throw new Error(`${path}: manifest exceeds ${MAX_MANIFEST_BYTES} bytes`);
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (
      !before.isFile() ||
      before.dev !== info.dev ||
      before.ino !== info.ino ||
      before.size !== info.size ||
      before.mtimeMs !== info.mtimeMs ||
      before.ctimeMs !== info.ctimeMs ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      bytes.length !== before.size
    ) {
      throw new Error(`${path}: manifest changed during capture`);
    }
    if (bytes.length > MAX_MANIFEST_BYTES) {
      throw new Error(`${path}: manifest exceeds ${MAX_MANIFEST_BYTES} bytes`);
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

export async function readManifestFile(
  path: string,
): Promise<string | undefined> {
  const bytes = await readManifestBytes(path);
  return bytes === undefined
    ? undefined
    : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function discoverSkills(
  source: string,
  root: string,
): Promise<{ packages: SkillPackage[]; diagnostics: Diagnostic[] }> {
  const packages: SkillPackage[] = [];
  const diagnostics: Diagnostic[] = [];
  const names = (await readdir(root)).sort();
  for (const name of names) {
    const directory = join(root, name);
    if (name.startsWith(".")) {
      continue;
    }
    try {
      const info = await lstat(directory);
      if (info.isSymbolicLink()) {
        throw new Error(`${directory}: linked packages are not supported`);
      }
      if (!info.isDirectory()) {
        continue;
      }
      const manifest = await readManifestFile(join(directory, "SKILL.md"));
      if (manifest === undefined) {
        throw new Error(`${directory}/SKILL.md: missing skill manifest`);
      }
      if (manifest.trim().length === 0) {
        throw new Error(`${directory}/SKILL.md: empty skill manifest`);
      }
      if (packages.length >= MAX_PACKAGES) {
        throw new Error(`${root}: more than ${MAX_PACKAGES} packages`);
      }
      packages.push({ source, directory, manifest });
    } catch (error) {
      diagnostics.push({
        location: directory,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { packages, diagnostics };
}
