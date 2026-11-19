import { z } from "zod";

const contentHash = z.string().regex(/^[a-f0-9]{64}$/);
export const definitionOriginSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("repository"),
    provider: z.string().min(1),
    repository: z.string().min(1),
    ref: z.string().min(1),
    commit: z.string().regex(/^[a-f0-9]{40,64}$/),
    path: z.string(),
    contentHash,
  }),
  z.object({
    kind: z.literal("directory"),
    source: z.string().min(1),
    path: z.string(),
    contentHash,
  }),
]);
export type DefinitionOrigin = z.infer<typeof definitionOriginSchema>;
