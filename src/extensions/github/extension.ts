import type { InstalledExtension } from "../contributions/index.ts";
import { githubRepositoryReader } from "./definitions.ts";

export function githubExtension(): InstalledExtension {
  return {
    definitionReaders: [{ name: "github", ...githubRepositoryReader() }],
  };
}
