import { fork, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { connect as connectTcp, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { connect as connectTls } from "node:tls";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  admitEvents,
  BoundaryViolation,
  toOrigin,
  type Action,
  type ActionResult,
  type AdmittedEvent,
  type Delivery,
  type Identities,
} from "./boundary.ts";
import {
  actionResultSchema,
  childMessageSchema,
  inboundEventSchema,
  type ChildMessage,
  type Declaration,
  type HostMessage,
  type Task,
} from "./protocol.ts";
import { createRedactionPatterns, redactValue } from "./redact.ts";

export interface BoundaryStorage {
  readBoundary(name: string): { hash: string; source: string } | undefined;
  readSecret(name: string): string | undefined;
  writeSecret(name: string, value: string): void;
  readIdentities(): Identities;
}

export interface BoundaryRuntimeOptions {
  log?: (line: string) => void;
  timeoutMs?: number;
}

export class UnknownBoundary extends Error {}

interface BoundaryInstance {
  readonly name: string;
  readonly hash: string;
  readonly child: ChildProcess;
  readonly loaded: Promise<Declaration>;
  declaration?: Declaration;
  readonly runningTasks: Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >;
  readonly sockets: Map<number, Socket>;
}

type FetchMessage = Extract<ChildMessage, { type: "fetch" }>;

const RUNNER_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const NODE_MODULES = resolve(RUNNER_DIRECTORY, "../../../node_modules");
const UNFORWARDED_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
]);

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function listReadablePaths(paths: readonly string[]): Promise<string[]> {
  const withRealPaths = await Promise.all(
    paths.map(async (path) => [path, await realpath(path)]),
  );
  return [...new Set(withRealPaths.flat())];
}

export class BoundaryRuntime {
  private readonly storage: BoundaryStorage;
  private readonly sourceDirectory: string;
  private readonly readablePaths: readonly string[];
  private readonly log: (line: string) => void;
  private readonly timeoutMs: number;
  private readonly instances = new Map<string, BoundaryInstance>();
  private lastId = 0;

  private constructor(
    storage: BoundaryStorage,
    sourceDirectory: string,
    readablePaths: readonly string[],
    options: BoundaryRuntimeOptions,
  ) {
    this.storage = storage;
    this.sourceDirectory = sourceDirectory;
    this.readablePaths = readablePaths;
    this.log = options.log ?? (() => {});
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  static async open(
    storage: BoundaryStorage,
    options: BoundaryRuntimeOptions = {},
  ): Promise<BoundaryRuntime> {
    if (!process.allowedNodeEnvironmentFlags.has("--allow-net")) {
      throw new Error(
        `Boundaries need a Node.js whose permission model restricts network access (26 or later); this is ${process.version}`,
      );
    }
    const sourceDirectory = await realpath(
      await mkdtemp(join(tmpdir(), "kaeno-boundaries-")),
    );
    const readablePaths = await listReadablePaths([
      RUNNER_DIRECTORY,
      NODE_MODULES,
      sourceDirectory,
    ]);
    return new BoundaryRuntime(
      storage,
      sourceDirectory,
      readablePaths,
      options,
    );
  }

  hasBoundary(name: string): boolean {
    return this.storage.readBoundary(name) !== undefined;
  }

  readDeclaration(name: string): Promise<Declaration> {
    return this.getOrStartInstance(name).loaded;
  }

  async performAction(name: string, action: Action): Promise<ActionResult> {
    const instance = this.getOrStartInstance(name);
    const declaration = await instance.loaded;
    if (!declaration.functions.includes("perform")) {
      throw new BoundaryViolation(`${name} cannot perform actions`);
    }
    const result = actionResultSchema.parse(
      await this.runTask(instance, declaration, "performAction", action),
    );
    if (result.verdict !== "allow") {
      return result;
    }
    const patterns = this.createRedactionPatterns(declaration);
    return { verdict: "allow", output: redactValue(result.output, patterns) };
  }

  async readDelivery(
    name: string,
    delivery: Delivery,
  ): Promise<AdmittedEvent[]> {
    const instance = this.getOrStartInstance(name);
    const declaration = await instance.loaded;
    if (!declaration.functions.includes("readDelivery")) {
      throw new BoundaryViolation(`${name} cannot read deliveries`);
    }
    const events = z.array(inboundEventSchema).parse(
      await this.runTask(instance, declaration, "readDelivery", {
        headers: delivery.headers,
        body: new Uint8Array(delivery.body),
      }),
    );
    const patterns = this.createRedactionPatterns(declaration);
    const redacted = events.map((event) => ({
      ...event,
      text: z.string().parse(redactValue(event.text, patterns)),
    }));
    return admitEvents(redacted, this.storage.readIdentities());
  }

  async inspectSource(
    name: string,
    source: { hash: string; source: string },
  ): Promise<Declaration> {
    const child = this.forkRunner(name, source);
    const inspected = Promise.withResolvers<Declaration>();
    const timer = setTimeout(
      () =>
        inspected.reject(
          new BoundaryViolation(`${name} took too long to load`),
        ),
      this.timeoutMs,
    );
    child.once("message", (raw) => {
      const message = childMessageSchema.safeParse(raw);
      if (message.data?.type === "loaded") {
        inspected.resolve(message.data.declaration);
      } else if (message.data?.type === "loadFailed") {
        inspected.reject(
          new BoundaryViolation(
            `${name} failed to load: ${message.data.error}`,
          ),
        );
      } else {
        inspected.reject(
          new BoundaryViolation(
            `${name} asked for access while being inspected`,
          ),
        );
      }
    });
    child.once("exit", () =>
      inspected.reject(new BoundaryViolation(`${name} exited while loading`)),
    );
    try {
      return await inspected.promise;
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  }

  async close(): Promise<void> {
    for (const name of [...this.instances.keys()]) {
      this.stopInstance(name);
    }
    await rm(this.sourceDirectory, { recursive: true, force: true });
  }

  private getOrStartInstance(name: string): BoundaryInstance {
    const source = this.storage.readBoundary(name);
    if (!source) {
      this.stopInstance(name);
      throw new UnknownBoundary(`No boundary "${name}"`);
    }
    const current = this.instances.get(name);
    if (current?.hash === source.hash) {
      return current;
    }
    this.stopInstance(name);
    const instance = this.startInstance(name, source);
    this.instances.set(name, instance);
    return instance;
  }

  private forkRunner(
    name: string,
    source: { hash: string; source: string },
  ): ChildProcess {
    const modulePath = join(this.sourceDirectory, `${source.hash}.mjs`);
    writeFileSync(modulePath, source.source);
    return fork(join(RUNNER_DIRECTORY, "runner.ts"), [modulePath, name], {
      execArgv: [
        "--permission",
        ...this.readablePaths.map((path) => `--allow-fs-read=${path}`),
      ],
      serialization: "advanced",
      env: {},
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
  }

  private startInstance(
    name: string,
    source: { hash: string; source: string },
  ): BoundaryInstance {
    const child = this.forkRunner(name, source);
    const loading = Promise.withResolvers<Declaration>();
    loading.promise.catch(() => {});
    const instance: BoundaryInstance = {
      name,
      hash: source.hash,
      child,
      loaded: loading.promise,
      runningTasks: new Map(),
      sockets: new Map(),
    };
    child.on("message", (raw) =>
      this.handleChildMessage(instance, loading, raw),
    );
    child.on("exit", () => {
      loading.reject(new BoundaryViolation(`${name} exited while loading`));
      if (this.instances.get(name) === instance) {
        this.stopInstance(name);
      }
    });
    return instance;
  }

  private stopInstance(name: string): void {
    const instance = this.instances.get(name);
    if (!instance) {
      return;
    }
    this.instances.delete(name);
    instance.child.kill();
    for (const socket of instance.sockets.values()) {
      socket.destroy();
    }
    for (const task of instance.runningTasks.values()) {
      task.reject(new Error(`boundary ${name} stopped`));
    }
  }

  private runTask(
    instance: BoundaryInstance,
    declaration: Declaration,
    task: Task,
    payload: unknown,
  ): Promise<unknown> {
    const id = ++this.lastId;
    const identities = this.storage.readIdentities();
    const finished = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => {
      this.log(`${instance.name}: timed out, stopping`);
      this.stopInstance(instance.name);
    }, this.timeoutMs);
    instance.runningTasks.set(id, {
      resolve: finished.resolve,
      reject: finished.reject,
    });
    this.sendToChild(instance, {
      type: "runTask",
      id,
      task,
      payload,
      secrets: this.readDeclaredSecrets(declaration),
      identities: {
        owner: [...identities.owner],
        trusted: [...identities.trusted],
      },
    });
    return finished.promise.finally(() => clearTimeout(timer));
  }

  private handleChildMessage(
    instance: BoundaryInstance,
    loading: PromiseWithResolvers<Declaration>,
    raw: unknown,
  ): void {
    const parsed = childMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.log(`${instance.name}: malformed message, stopping`);
      this.stopInstance(instance.name);
      return;
    }
    const message = parsed.data;
    if (message.type === "loaded" && instance.declaration) {
      this.log(`${instance.name}: declared itself twice, stopping`);
      this.stopInstance(instance.name);
      return;
    }
    if (message.type === "loaded") {
      instance.declaration = message.declaration;
      loading.resolve(message.declaration);
      return;
    }
    if (message.type === "loadFailed") {
      loading.reject(
        new BoundaryViolation(
          `${instance.name} failed to load: ${message.error}`,
        ),
      );
      this.stopInstance(instance.name);
      return;
    }
    const declaration = instance.declaration;
    if (!declaration) {
      this.log(`${instance.name}: spoke before loading, stopping`);
      this.stopInstance(instance.name);
      return;
    }
    switch (message.type) {
      case "taskFinished":
        return this.finishTask(instance, message);
      case "fetch":
        return this.answerRequest(
          instance,
          message.id,
          this.fetchForChild(instance, declaration, message),
        );
      case "connect":
        return this.answerRequest(
          instance,
          message.id,
          this.connectForChild(instance, declaration, message.upstream),
        );
      case "rotateSecret":
        return this.rotateSecretForChild(instance, declaration, message);
      case "writeStream":
        instance.sockets.get(message.stream)?.write(message.chunk);
        return;
      case "endStream":
        instance.sockets.get(message.stream)?.end();
        return;
    }
  }

  private finishTask(
    instance: BoundaryInstance,
    message: Extract<ChildMessage, { type: "taskFinished" }>,
  ): void {
    const task = instance.runningTasks.get(message.id);
    instance.runningTasks.delete(message.id);
    if (message.ok) {
      task?.resolve(message.value);
      return;
    }
    const error = message.isViolation
      ? new BoundaryViolation(message.error ?? "refused")
      : new Error(message.error ?? "failed");
    task?.reject(error);
  }

  private answerRequest(
    instance: BoundaryInstance,
    id: number,
    work: Promise<unknown>,
  ): void {
    work.then(
      (value) =>
        this.sendToChild(instance, {
          type: "answerRequest",
          id,
          ok: true,
          value,
        }),
      (error: unknown) =>
        this.sendToChild(instance, {
          type: "answerRequest",
          id,
          ok: false,
          value: undefined,
          error: describeError(error),
        }),
    );
  }

  private assertDeclaredUpstream(
    instance: BoundaryInstance,
    declaration: Declaration,
    url: string,
  ): void {
    const declaredOrigins = declaration.upstreams.map(toOrigin);
    if (!declaredOrigins.includes(toOrigin(url))) {
      throw new BoundaryViolation(
        `${instance.name} did not declare upstream ${toOrigin(url)}`,
      );
    }
  }

  private async fetchForChild(
    instance: BoundaryInstance,
    declaration: Declaration,
    message: FetchMessage,
  ): Promise<unknown> {
    this.assertDeclaredUpstream(instance, declaration, message.url);
    const response = await fetch(message.url, {
      method: message.method,
      headers: message.headers,
      ...(message.body ? { body: Buffer.from(message.body) } : {}),
      redirect: "manual",
    });
    this.log(
      `${instance.name} ${message.method} ${toOrigin(message.url)} -> ${response.status}`,
    );
    return {
      status: response.status,
      headers: [...response.headers].filter(
        ([header]) => !UNFORWARDED_RESPONSE_HEADERS.has(header),
      ),
      body: new Uint8Array(await response.arrayBuffer()),
    };
  }

  private async connectForChild(
    instance: BoundaryInstance,
    declaration: Declaration,
    upstream: string,
  ): Promise<number> {
    this.assertDeclaredUpstream(instance, declaration, upstream);
    const url = new URL(upstream);
    const port = Number(url.port);
    if (!port) {
      throw new BoundaryViolation(`${upstream} needs an explicit port`);
    }
    const isPlainTcp = url.protocol === "tcp:";
    const socket = isPlainTcp
      ? connectTcp(port, url.hostname)
      : connectTls({ host: url.hostname, port, servername: url.hostname });
    await new Promise<void>((resolve, reject) => {
      socket.once(isPlainTcp ? "connect" : "secureConnect", () => resolve());
      socket.once("error", reject);
    });
    const stream = ++this.lastId;
    instance.sockets.set(stream, socket);
    this.log(`${instance.name} connected to ${toOrigin(upstream)}`);
    socket.on("data", (chunk: Buffer) =>
      this.sendToChild(instance, {
        type: "streamData",
        stream,
        chunk: new Uint8Array(chunk),
      }),
    );
    socket.on("end", () =>
      this.sendToChild(instance, { type: "streamEnded", stream }),
    );
    socket.on("error", (error) =>
      this.sendToChild(instance, {
        type: "streamFailed",
        stream,
        error: error.message,
      }),
    );
    socket.on("close", () => instance.sockets.delete(stream));
    return stream;
  }

  private rotateSecretForChild(
    instance: BoundaryInstance,
    declaration: Declaration,
    message: Extract<ChildMessage, { type: "rotateSecret" }>,
  ): void {
    if (!declaration.secrets.includes(message.name)) {
      this.log(`${instance.name} may not rotate ${message.name}`);
      return;
    }
    this.storage.writeSecret(message.name, message.value);
    this.log(`${instance.name} rotated ${message.name}`);
  }

  private readDeclaredSecrets(
    declaration: Declaration,
  ): Record<string, string> {
    const secrets: Record<string, string> = {};
    for (const name of declaration.secrets) {
      const value = this.storage.readSecret(name);
      if (value !== undefined) {
        secrets[name] = value;
      }
    }
    return secrets;
  }

  private createRedactionPatterns(declaration: Declaration): Buffer[] {
    return createRedactionPatterns(
      Object.values(this.readDeclaredSecrets(declaration)),
    );
  }

  private sendToChild(instance: BoundaryInstance, message: HostMessage): void {
    if (instance.child.connected) {
      instance.child.send(message);
    }
  }
}
