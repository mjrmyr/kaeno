import { expectTypeOf, it } from "vitest";
import type { Binding, KaenoExtension } from "../../core/application/index.ts";
import type { SkillCatalog } from "../../extensions/skills/index.ts";
import type {
  AssignedContributions,
  InstalledExtension,
} from "./extensions.ts";

it("requires recovery validation when an extension produces private assignment data", () => {
  type Producer = (
    assigned: AssignedContributions,
  ) => Pick<Binding, "version" | "value">;
  expectTypeOf<{
    runtime: KaenoExtension;
    bind: Producer;
  }>().not.toMatchTypeOf<InstalledExtension>();
  expectTypeOf<{
    runtime: KaenoExtension & { validateBinding(binding: Binding): void };
    bind: Producer;
  }>().toMatchTypeOf<InstalledExtension>();
  expectTypeOf<{
    runtime: KaenoExtension;
  }>().toMatchTypeOf<InstalledExtension>();
  expectTypeOf<{}>().not.toMatchTypeOf<InstalledExtension>();
  expectTypeOf<{
    runtime: KaenoExtension;
    skills: SkillCatalog;
  }>().toMatchTypeOf<InstalledExtension>();
  expectTypeOf<{
    runtime: KaenoExtension;
    skills: SkillCatalog;
    bind: Producer;
  }>().not.toMatchTypeOf<InstalledExtension>();
  expectTypeOf<"definitionReaders">().not.toMatchTypeOf<
    keyof InstalledExtension
  >();
});
