import { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  BoundaryViolation,
  performAction,
  readDelivery,
  type Boundary,
  type BoundaryHost,
  type Identities,
} from "./boundary.ts";
import { boundaryKit, type BoundaryFactory } from "./kit.ts";
import {
  declarationSchema,
  fetchedResponseSchema,
  hostMessageSchema,
  type ChildMessage,
  type Declaration,
  type HostMessage,
} from "./protocol.ts";

const STATUSES_WITHOUT_BODY = new Set([101, 103, 204, 205, 304]);
const [modulePath = "", boundaryName = ""] = process.argv.slice(2);
const boundaryState = new Map<string, unknown>();
const openRequests = new Map<
  number,
  { resolve(value: unknown): void; reject(error: Error): void }
>();
const openStreams = new Map<number, Duplex>();
let lastRequestId = 0;

function sendToHost(message: ChildMessage): void {
  process.send?.(message);
}

function requestFromHost(
  message: ChildMessage & { id: number },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    openRequests.set(message.id, { resolve, reject });
    sendToHost(message);
  });
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const resource = "resource" in error ? ` ${String(error.resource)}` : "";
  return `${error.message}${resource}`;
}

async function readRequestBody(
  init?: RequestInit,
): Promise<Uint8Array | undefined> {
  if (init?.body === undefined || init.body === null) {
    return undefined;
  }
  const request = new Request("http://body.invalid", {
    method: "POST",
    body: init.body,
  });
  return new Uint8Array(await request.arrayBuffer());
}

async function fetchThroughHost(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const body = await readRequestBody(init);
  const fetched = fetchedResponseSchema.parse(
    await requestFromHost({
      type: "fetch",
      id: ++lastRequestId,
      url,
      method: init?.method ?? "GET",
      headers: [...new Headers(init?.headers).entries()],
      ...(body ? { body } : {}),
    }),
  );
  const hasBody = !STATUSES_WITHOUT_BODY.has(fetched.status);
  return new Response(hasBody ? Buffer.from(fetched.body) : null, {
    status: fetched.status,
    headers: fetched.headers,
  });
}

async function connectThroughHost(upstream: string): Promise<Duplex> {
  const stream = z
    .number()
    .parse(
      await requestFromHost({ type: "connect", id: ++lastRequestId, upstream }),
    );
  const socket = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, done) {
      sendToHost({ type: "writeStream", stream, chunk: new Uint8Array(chunk) });
      done();
    },
    final(done) {
      sendToHost({ type: "endStream", stream });
      done();
    },
  });
  openStreams.set(stream, socket);
  return socket;
}

function createHostBridge(
  secrets: Readonly<Record<string, string>>,
  identities: Identities,
): BoundaryHost {
  return {
    identities,
    readSecret: (name) => secrets[name],
    writeSecret: (name, value) =>
      sendToHost({ type: "rotateSecret", name, value }),
    fetch: fetchThroughHost,
    connect: connectThroughHost,
    getState: () => boundaryState,
  };
}

const deliverySchema = z.object({
  headers: z.record(z.string(), z.string()),
  body: z.instanceof(Uint8Array).transform((body) => Buffer.from(body)),
});
const actionSchema = z.object({ operation: z.string(), input: z.unknown() });

function runTask(
  boundary: Boundary,
  message: Extract<HostMessage, { type: "runTask" }>,
): Promise<unknown> {
  const host = createHostBridge(message.secrets, message.identities);
  return message.task === "performAction"
    ? performAction(boundary, actionSchema.parse(message.payload), host)
    : readDelivery(boundary, deliverySchema.parse(message.payload), host);
}

function reportTaskResult(id: number, task: Promise<unknown>): void {
  task.then(
    (value) => sendToHost({ type: "taskFinished", id, ok: true, value }),
    (error: unknown) =>
      sendToHost({
        type: "taskFinished",
        id,
        ok: false,
        value: undefined,
        error: describeError(error),
        isViolation:
          error instanceof BoundaryViolation || error instanceof z.ZodError,
      }),
  );
}

function settleRequest(
  message: Extract<HostMessage, { type: "answerRequest" }>,
): void {
  const request = openRequests.get(message.id);
  openRequests.delete(message.id);
  if (message.ok) {
    request?.resolve(message.value);
  } else {
    request?.reject(new BoundaryViolation(message.error ?? "refused"));
  }
}

function handleHostMessage(boundary: Boundary, raw: unknown): void {
  const message = hostMessageSchema.parse(raw);
  switch (message.type) {
    case "runTask":
      return reportTaskResult(message.id, runTask(boundary, message));
    case "answerRequest":
      return settleRequest(message);
    case "streamData":
      openStreams.get(message.stream)?.push(Buffer.from(message.chunk));
      return;
    case "streamEnded":
      openStreams.get(message.stream)?.push(null);
      openStreams.delete(message.stream);
      return;
    case "streamFailed":
      openStreams.get(message.stream)?.destroy(new Error(message.error));
      openStreams.delete(message.stream);
      return;
  }
}

async function loadBoundary(): Promise<Boundary> {
  const module = z
    .object({
      default: z.custom<BoundaryFactory>(
        (value) => typeof value === "function",
      ),
    })
    .parse(await import(pathToFileURL(modulePath).href));
  return { ...module.default(boundaryKit), name: boundaryName };
}

function describeDeclaration(boundary: Boundary): Declaration {
  return declarationSchema.parse({
    description: boundary.description,
    secrets: [...boundary.secrets],
    upstreams: [...boundary.upstreams],
    functions: (["decide", "perform", "readDelivery"] as const).filter(
      (name) => typeof boundary[name] === "function",
    ),
  });
}

try {
  const boundary = await loadBoundary();
  process.on("message", (raw) => handleHostMessage(boundary, raw));
  sendToHost({ type: "loaded", declaration: describeDeclaration(boundary) });
} catch (error) {
  sendToHost({ type: "loadFailed", error: describeError(error) });
  process.disconnect?.();
}
