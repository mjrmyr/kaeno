import type { Binding, KaenoExtension } from "../../core/application/index.ts";

export interface AssignedContributions {
  readonly tools: readonly string[];
}

export type InstalledExtension =
  | { readonly runtime: KaenoExtension; readonly bind?: never }
  | {
      readonly runtime: KaenoExtension & {
        validateBinding(binding: Binding): void;
      };
      bind(
        assigned: AssignedContributions,
      ): Pick<Binding, "version" | "value"> | undefined;
    };
