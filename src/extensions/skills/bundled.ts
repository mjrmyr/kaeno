import { join } from "node:path";
import { discoverSkills } from "./directory.ts";
import { loadSkills, type SkillCatalog } from "./skills.ts";

export const KAENO_ROUTER_SKILLS = ["kaeno:egress"];

export async function loadBundledSkills(): Promise<SkillCatalog> {
  const snapshot = await discoverSkills(
    "kaeno",
    join(import.meta.dirname, "../../../skills"),
  );
  const loaded = await loadSkills(snapshot.packages);
  const diagnostics = [...snapshot.diagnostics, ...loaded.diagnostics];
  if (diagnostics.length > 0) {
    throw new Error(
      `Invalid bundled skills: ${diagnostics.map((item) => `${item.location}: ${item.message}`).join("; ")}`,
    );
  }
  return loaded.catalog;
}
