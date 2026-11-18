import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface DataDirectory {
  readonly durableFile: string;
  readonly kaeno: DatabaseSync;
}

export async function openDataDirectory(
  directory: string,
): Promise<DataDirectory> {
  const root = resolve(directory);
  await mkdir(root, { recursive: true });
  return {
    durableFile: join(root, "durable.sqlite"),
    kaeno: new DatabaseSync(join(root, "kaeno.sqlite"), { timeout: 5000 }),
  };
}
