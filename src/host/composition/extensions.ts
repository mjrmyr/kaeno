import type { Binding, KaenoExtension } from "../../core/application/index.ts";
import type { SkillCatalog } from "../../extensions/skills/index.ts";

export interface AssignedContributions {
  readonly tools: readonly string[];
  readonly skills: readonly string[];
}

export type InstalledExtension = {
  readonly skills?: SkillCatalog;
} & (
  | { readonly runtime: KaenoExtension; readonly bind?: never }
  | {
      readonly runtime: KaenoExtension & {
        validateBinding(binding: Binding): void;
      };
      bind(
        assigned: AssignedContributions,
      ): Pick<Binding, "version" | "value"> | undefined;
    }
);
