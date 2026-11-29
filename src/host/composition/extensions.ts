import type { Binding, KaenoExtension } from "../../core/application/index.ts";
import type { DefinitionReader } from "../../extensions/definitions/index.ts";
import type { SkillCatalog } from "../../extensions/skills/index.ts";

export interface AssignedContributions {
  readonly tools: readonly string[];
  readonly skills: readonly string[];
}

export type AgentExtension = {
  readonly skills?: SkillCatalog;
  readonly definitionReaders?: readonly DefinitionReader[];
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

export type InstalledExtension =
  | AgentExtension
  | {
      readonly definitionReaders: readonly DefinitionReader[];
      readonly runtime?: never;
      readonly skills?: never;
      readonly bind?: never;
    };
