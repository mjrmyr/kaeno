import { z } from "zod";

const createdPullSchema = z.object({
  number: z.number().int().positive(),
  base: z.object({ repo: z.object({ full_name: z.string() }) }),
});

function pullThread(body: unknown): string | undefined {
  const pull = createdPullSchema.safeParse(body);
  return pull.success
    ? `github:${pull.data.base.repo.full_name}#${pull.data.number}`
    : undefined;
}

export const GITHUB_CREATED_THREADS = [
  {
    endpoint: "github",
    method: "POST",
    path: /^\/repos\/[^/]+\/[^/]+\/pulls$/,
    thread: pullThread,
  },
];
