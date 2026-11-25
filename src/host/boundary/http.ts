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

export function parseHttpInput(action: Action): HttpInput {
  if (action.operation !== "http") {
    throw new BoundaryViolation(`unsupported operation ${action.operation}`);
  }
  return httpInputSchema.parse(action.input);
}

function assertPathStaysInUpstream(path: string): void {
  const segments = path.replace(/\?.*$/s, "").split("/");
  const escapes = segments.some((segment) => {
    const decoded = decodeURIComponent(segment);
    return decoded === "." || decoded === ".." || /[/\\]/.test(decoded);
  });
  if (escapes) {
    throw new BoundaryViolation(`path ${path} escapes the upstream`);
  }
}

export function forwardHttp(options: {
  upstream: string;
  buildHeaders(context: BoundaryContext): Record<string, string>;
}): (action: Action, context: BoundaryContext) => Promise<HttpOutput> {
  const base = options.upstream.replace(/\/$/, "");
  return async (action, context) => {
    const input = parseHttpInput(action);
    assertPathStaysInUpstream(input.path);
    const response = await context.fetch(`${base}${input.path}`, {
      method: input.method,
      headers: { ...input.headers, ...options.buildHeaders(context) },
      ...(input.body === undefined ? {} : { body: input.body }),
    });
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  };
}

export function allowMethods(
  allowed: readonly string[],
): (action: Action) => Decision {
  return (action) => {
    const { method } = parseHttpInput(action);
    return allowed.includes(method)
      ? { verdict: "allow" }
      : { verdict: "deny", reason: `${method} is not allowed` };
  };
}
