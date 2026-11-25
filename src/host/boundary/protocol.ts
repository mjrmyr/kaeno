import { z } from "zod";

const bytes = z.custom<Uint8Array>((value) => value instanceof Uint8Array);
const identity = z.custom<`${string}:${string}`>(
  (value) => typeof value === "string" && /^[^:\s]+:\S+$/.test(value),
);
const headerList = z.array(z.tuple([z.string(), z.string()]));

export const identitiesSchema = z
  .object({
    owner: z.array(identity).default([]),
    trusted: z.array(identity).default([]),
  })
  .strict();

export const declarationSchema = z
  .object({
    description: z.string().min(1).max(16_000),
    secrets: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)),
    upstreams: z.array(z.url()),
    functions: z.array(z.enum(["decide", "perform", "readDelivery"])),
  })
  .strict();

export type Declaration = z.infer<typeof declarationSchema>;

export const fetchedResponseSchema = z
  .object({ status: z.number().int(), headers: headerList, body: bytes })
  .strict();

export const inboundEventSchema = z
  .object({
    id: z.string().min(1).max(200),
    thread: z.string().min(1).max(200),
    actor: identity,
    text: z.string().max(64_000),
  })
  .strict();

export const actionResultSchema = z.discriminatedUnion("verdict", [
  z.object({ verdict: z.literal("allow"), output: z.unknown() }).strict(),
  z.object({ verdict: z.literal("deny"), reason: z.string() }).strict(),
  z.object({ verdict: z.literal("escalate"), reason: z.string() }).strict(),
]);

export const taskSchema = z.enum(["performAction", "readDelivery"]);
export type Task = z.infer<typeof taskSchema>;

export const childMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("loaded"), declaration: declarationSchema }),
  z.object({ type: z.literal("loadFailed"), error: z.string() }),
  z.object({
    type: z.literal("taskFinished"),
    id: z.number(),
    ok: z.boolean(),
    value: z.unknown(),
    error: z.string().optional(),
    isViolation: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("fetch"),
    id: z.number(),
    url: z.string(),
    method: z.string(),
    headers: headerList,
    body: bytes.optional(),
  }),
  z.object({
    type: z.literal("connect"),
    id: z.number(),
    upstream: z.string(),
  }),
  z.object({
    type: z.literal("rotateSecret"),
    name: z.string(),
    value: z.string(),
  }),
  z.object({
    type: z.literal("writeStream"),
    stream: z.number(),
    chunk: bytes,
  }),
  z.object({ type: z.literal("endStream"), stream: z.number() }),
]);

export type ChildMessage = z.infer<typeof childMessageSchema>;

export const hostMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("runTask"),
    id: z.number(),
    task: taskSchema,
    payload: z.unknown(),
    secrets: z.record(z.string(), z.string()),
    identities: identitiesSchema,
  }),
  z.object({
    type: z.literal("answerRequest"),
    id: z.number(),
    ok: z.boolean(),
    value: z.unknown(),
    error: z.string().optional(),
  }),
  z.object({ type: z.literal("streamData"), stream: z.number(), chunk: bytes }),
  z.object({ type: z.literal("streamEnded"), stream: z.number() }),
  z.object({
    type: z.literal("streamFailed"),
    stream: z.number(),
    error: z.string(),
  }),
]);

export type HostMessage = z.infer<typeof hostMessageSchema>;
