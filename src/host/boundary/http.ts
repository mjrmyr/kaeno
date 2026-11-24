import { z } from "zod";
import {
  BoundaryViolation,
  type Action,
  type BoundaryContext,
  type Decision,
} from "./boundary.ts";

export const httpInputSchema = z
  .object({
    method: z.string().regex(/^[A-Z]{1,20}$/),
    path: z.string().startsWith("/"),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.union([z.string(), z.instanceof(Uint8Array)]).optional(),
  })
  .strict();

export type HttpInput = z.infer<typeof httpInputSchema>;

export interface HttpOutput {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

export function httpInput(action: Action): HttpInput {
  if (action.operation !== "http") {
    throw new BoundaryViolation(`unsupported operation ${action.operation}`);
  }
  return httpInputSchema.parse(action.input);
}

function pinned(path: string): string {
  const segments = path.replace(/\?.*$/s, "").split("/");
  if (
    segments.some((segment) => {
      const decoded = decodeURIComponent(segment);
      return decoded === "." || decoded === ".." || /[/\\]/.test(decoded);
    })
  ) {
    throw new BoundaryViolation(`path ${path} escapes the upstream`);
  }
  return path;
}

export function httpBroker(options: {
  upstream: string;
  headers(context: BoundaryContext): Record<string, string>;
}): (action: Action, context: BoundaryContext) => Promise<HttpOutput> {
  const base = options.upstream.replace(/\/$/, "");
  return async (action, context) => {
    const input = httpInput(action);
    const response = await context.fetch(`${base}${pinned(input.path)}`, {
      method: input.method,
      headers: { ...input.headers, ...options.headers(context) },
      ...(input.body === undefined ? {} : { body: input.body }),
    });
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  };
}

export function methods(
  allowed: readonly string[],
): (action: Action) => Decision {
  return (action) => {
    const { method } = httpInput(action);
    return allowed.includes(method)
      ? { verdict: "allow" }
      : { verdict: "deny", reason: `${method} is not allowed` };
  };
}
