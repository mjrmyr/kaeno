import { z } from "zod";

const bytes = z.custom<Uint8Array>((value) => value instanceof Uint8Array);
const identity = z.custom<`${string}:${string}`>(
  (value) => typeof value === "string" && /^[^:\s]+:\S+$/.test(value),
);

export const identitiesSchema = z
  .object({
    owner: z.array(identity).default([]),
    trusted: z.array(identity).default([]),
  })
  .strict();

export const declarationSchema = z
  .object({
    secrets: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)),
    upstreams: z.array(z.url()),
    functions: z.array(z.enum(["policy", "broker", "mapper"])),
  })
  .strict();

export type Declaration = z.infer<typeof declarationSchema>;

export const fetchRequestSchema = z
  .object({
    method: z.string(),
    headers: z.array(z.tuple([z.string(), z.string()])),
    body: bytes.optional(),
  })
  .strict();

export const fetchResponseSchema = z
  .object({
    status: z.number().int(),
    headers: z.array(z.tuple([z.string(), z.string()])),
    body: bytes,
  })
  .strict();

export const inboundEventSchema = z
  .object({
    id: z.string().min(1).max(200),
    thread: z.string().min(1).max(200),
    actor: identity,
    text: z.string().max(64_000),
  })
  .strict();

export const crossingSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done"), output: z.unknown() }).strict(),
  z.object({ status: z.literal("denied"), reason: z.string() }).strict(),
  z.object({ status: z.literal("escalated"), reason: z.string() }).strict(),
]);

export const childMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), declaration: declarationSchema }),
  z.object({ type: z.literal("failed"), error: z.string() }),
  z.object({
    type: z.literal("done"),
    id: z.number(),
    ok: z.boolean(),
    value: z.unknown(),
    error: z.string().optional(),
    violation: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("fetch"),
    id: z.number(),
    url: z.string(),
    init: fetchRequestSchema,
  }),
  z.object({
    type: z.literal("connect"),
    id: z.number(),
    upstream: z.string(),
  }),
  z.object({ type: z.literal("rotate"), name: z.string(), value: z.string() }),
  z.object({ type: z.literal("write"), stream: z.number(), chunk: bytes }),
  z.object({ type: z.literal("end"), stream: z.number() }),
]);

export type ChildMessage = z.infer<typeof childMessageSchema>;

export const hostMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run"),
    id: z.number(),
    kind: z.enum(["cross", "map"]),
    payload: z.unknown(),
    secrets: z.record(z.string(), z.string()),
    identities: identitiesSchema,
  }),
  z.object({
    type: z.literal("reply"),
    id: z.number(),
    ok: z.boolean(),
    value: z.unknown(),
    error: z.string().optional(),
  }),
  z.object({ type: z.literal("data"), stream: z.number(), chunk: bytes }),
  z.object({ type: z.literal("end"), stream: z.number() }),
  z.object({ type: z.literal("error"), stream: z.number(), error: z.string() }),
]);

export type HostMessage = z.infer<typeof hostMessageSchema>;
