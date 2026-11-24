import { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  BoundaryViolation,
  contextFor,
  cross,
  type Boundary,
  type Host,
} from "./boundary.ts";
import { boundaryKit, type BoundaryFactory } from "./kit.ts";
import {
  declarationSchema,
  hostMessageSchema,
  type ChildMessage,
  type HostMessage,
} from "./protocol.ts";

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

function send(message: ChildMessage): void {
  process.send?.(message);
}

const [file = "", name = ""] = process.argv.slice(2);
const state = new Map<string, unknown>();
const pending = new Map<
  number,
  { resolve(value: unknown): void; reject(error: Error): void }
>();
const streams = new Map<number, Duplex>();
let counter = 0;

function call(message: ChildMessage & { id: number }): Promise<unknown> {
  return new Promise((resolve, reject) => {
    pending.set(message.id, { resolve, reject });
    send(message);
  });
}

async function bodyOf(init?: RequestInit): Promise<Uint8Array | undefined> {
  if (init?.body === undefined || init.body === null) {
    return undefined;
  }
  const request = new Request("http://body.invalid", {
    method: "POST",
    body: init.body,
  });
  return new Uint8Array(await request.arrayBuffer());
}

function hostFor(
  secrets: Readonly<Record<string, string>>,
  identities: Host["identities"],
): Host {
  return {
    identities,
    secret: (secret) => secrets[secret],
    rotate(secret, value) {
      send({ type: "rotate", name: secret, value });
    },
    async fetch(url, init) {
      const body = await bodyOf(init);
      const reply = z
        .object({
          status: z.number(),
          headers: z.array(z.tuple([z.string(), z.string()])),
          body: z.instanceof(Uint8Array),
        })
        .parse(
          await call({
            type: "fetch",
            id: ++counter,
            url,
            init: {
              method: init?.method ?? "GET",
              headers: [...new Headers(init?.headers).entries()],
              ...(body ? { body } : {}),
            },
          }),
        );
      return new Response(NULL_BODY.has(reply.status) ? null : reply.body, {
        status: reply.status,
        headers: reply.headers,
      });
    },
    async connect(upstream) {
      const stream = z
        .number()
        .parse(await call({ type: "connect", id: ++counter, upstream }));
      const socket = new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, done) {
          send({ type: "write", stream, chunk: new Uint8Array(chunk) });
          done();
        },
        final(done) {
          send({ type: "end", stream });
          done();
        },
      });
      streams.set(stream, socket);
      return socket;
    },
    state: () => state,
  };
}

async function run(
  boundary: Boundary,
  message: Extract<HostMessage, { type: "run" }>,
): Promise<unknown> {
  const host = hostFor(message.secrets, message.identities);
  if (message.kind === "cross") {
    return cross(
      boundary,
      z
        .object({ operation: z.string(), input: z.unknown() })
        .parse(message.payload),
      host,
    );
  }
  if (!boundary.mapper) {
    throw new BoundaryViolation(`${boundary.name} has no mapper`);
  }
  return boundary.mapper(
    z
      .object({
        headers: z.record(z.string(), z.string()),
        body: z.instanceof(Uint8Array).transform((body) => Buffer.from(body)),
      })
      .parse(message.payload),
    contextFor(boundary, host),
  );
}

function receive(boundary: Boundary, raw: unknown): void {
  const message = hostMessageSchema.parse(raw);
  if (message.type === "run") {
    run(boundary, message).then(
      (value) => send({ type: "done", id: message.id, ok: true, value }),
      (error: unknown) =>
        send({
          type: "done",
          id: message.id,
          ok: false,
          value: undefined,
          error: error instanceof Error ? error.message : String(error),
          violation:
            error instanceof BoundaryViolation || error instanceof z.ZodError,
        }),
    );
    return;
  }
  if (message.type === "reply") {
    const waiting = pending.get(message.id);
    pending.delete(message.id);
    if (message.ok) {
      waiting?.resolve(message.value);
    } else {
      waiting?.reject(new BoundaryViolation(message.error ?? "refused"));
    }
    return;
  }
  const socket = streams.get(message.stream);
  if (message.type === "data") {
    socket?.push(Buffer.from(message.chunk));
  } else if (message.type === "end") {
    socket?.push(null);
    streams.delete(message.stream);
  } else {
    socket?.destroy(new Error(message.error));
    streams.delete(message.stream);
  }
}

try {
  const module = z
    .object({
      default: z.custom<BoundaryFactory>(
        (value) => typeof value === "function",
      ),
    })
    .parse(await import(pathToFileURL(file).href));
  const boundary: Boundary = { ...module.default(boundaryKit), name };
  const declaration = declarationSchema.parse({
    secrets: [...boundary.secrets],
    upstreams: [...boundary.upstreams],
    functions: (["policy", "broker", "mapper"] as const).filter(
      (kind) => typeof boundary[kind] === "function",
    ),
  });
  process.on("message", (raw) => receive(boundary, raw));
  send({ type: "ready", declaration });
} catch (error) {
  send({
    type: "failed",
    error:
      error instanceof Error
        ? `${error.message} ${"resource" in error ? String(error.resource) : ""}`.trim()
        : String(error),
  });
  process.disconnect?.();
}
