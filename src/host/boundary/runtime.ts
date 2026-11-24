import { fork, type ChildProcess } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { connect as tcpConnect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  authorityOf,
  BoundaryViolation,
  type Action,
  type AdmittedEvent,
  type Crossing,
  type Delivery,
  type Identities,
} from "./boundary.ts";
import {
  childMessageSchema,
  crossingSchema,
  inboundEventSchema,
  type ChildMessage,
  type Declaration,
  type HostMessage,
} from "./protocol.ts";
import { scrub, secretValues } from "./redact.ts";

export interface BoundarySources {
  boundary(name: string): { hash: string; source: string } | undefined;
  secret(name: string): string | undefined;
  rotate(name: string, value: string): void;
  identities(): Identities;
}

export interface BoundaryRuntimeOptions {
  log?: (line: string) => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class UnknownBoundary extends Error {}

interface Running {
  hash: string;
  child: ChildProcess;
  declaration: Promise<Declaration>;
  runs: Map<
    number,
    { resolve(value: unknown): void; reject(error: Error): void }
  >;
  sockets: Map<number, Socket>;
}

const here = dirname(fileURLToPath(import.meta.url));
const DROPPED_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
]);

function originOf(value: string): string {
  const url = new URL(value);
  return `${url.protocol}//${url.host}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class BoundaryRuntime {
  private readonly sources: BoundarySources;
  private readonly directory: string;
  private readonly reads: readonly string[];
  private readonly log: (line: string) => void;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;
  private readonly running = new Map<string, Running>();
  private counter = 0;

  private constructor(
    sources: BoundarySources,
    directory: string,
    reads: readonly string[],
    options: BoundaryRuntimeOptions,
  ) {
    this.sources = sources;
    this.directory = directory;
    this.reads = reads;
    this.log = options.log ?? (() => {});
    this.fetcher = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  static async open(
    sources: BoundarySources,
    options: BoundaryRuntimeOptions = {},
  ): Promise<BoundaryRuntime> {
    if (!process.allowedNodeEnvironmentFlags.has("--allow-net")) {
      throw new Error(
        `Boundaries need a Node.js whose permission model restricts network access (26 or later); this is ${process.version}`,
      );
    }
    const directory = await realpath(
      await mkdtemp(join(tmpdir(), "kaeno-boundaries-")),
    );
    const modules = resolve(here, "../../../node_modules");
    const reads = [
      ...new Set(
        (
          await Promise.all(
            [here, modules, directory].map(async (path) => [
              path,
              await realpath(path),
            ]),
          )
        ).flat(),
      ),
    ];
    return new BoundaryRuntime(sources, directory, reads, options);
  }

  has(name: string): boolean {
    return this.sources.boundary(name) !== undefined;
  }

  async declaration(name: string): Promise<Declaration> {
    return (await this.ensure(name)).declaration;
  }

  async cross(name: string, action: Action): Promise<Crossing> {
    const running = await this.ensure(name);
    const declaration = await running.declaration;
    if (!declaration.functions.includes("broker")) {
      throw new BoundaryViolation(`${name} has no broker`);
    }
    const crossing = crossingSchema.parse(
      await this.run(name, running, declaration, "cross", action),
    );
    return crossing.status === "done"
      ? {
          status: "done",
          output: scrub(crossing.output, this.secretsOf(declaration)),
        }
      : crossing;
  }

  async receive(name: string, delivery: Delivery): Promise<AdmittedEvent[]> {
    const running = await this.ensure(name);
    const declaration = await running.declaration;
    if (!declaration.functions.includes("mapper")) {
      throw new BoundaryViolation(`${name} has no mapper`);
    }
    const events = z.array(inboundEventSchema).parse(
      await this.run(name, running, declaration, "map", {
        headers: delivery.headers,
        body: new Uint8Array(delivery.body),
      }),
    );
    const identities = this.sources.identities();
    const secrets = this.secretsOf(declaration);
    return events.map((event) => ({
      ...event,
      text: z.string().parse(scrub(event.text, secrets)),
      authority: authorityOf(identities, event.actor),
    }));
  }

  async close(): Promise<void> {
    for (const name of [...this.running.keys()]) {
      this.stop(name);
    }
    await rm(this.directory, { recursive: true, force: true });
  }

  private secretsOf(declaration: Declaration): Buffer[] {
    return secretValues(
      declaration.secrets.flatMap((name) => this.sources.secret(name) ?? []),
    );
  }

  private stop(name: string): void {
    const running = this.running.get(name);
    if (!running) {
      return;
    }
    this.running.delete(name);
    running.child.kill();
    for (const socket of running.sockets.values()) {
      socket.destroy();
    }
    for (const run of running.runs.values()) {
      run.reject(new Error(`boundary ${name} stopped`));
    }
  }

  private async ensure(name: string): Promise<Running> {
    const source = this.sources.boundary(name);
    if (!source) {
      this.stop(name);
      throw new UnknownBoundary(`No boundary "${name}"`);
    }
    const current = this.running.get(name);
    if (current?.hash === source.hash) {
      return current;
    }
    this.stop(name);
    const file = join(this.directory, `${source.hash}.mjs`);
    await writeFile(file, source.source);
    const latest = this.running.get(name);
    if (latest?.hash === source.hash) {
      return latest;
    }
    const child = fork(join(here, "runner.ts"), [file, name], {
      execArgv: [
        "--permission",
        ...this.reads.map((path) => `--allow-fs-read=${path}`),
      ],
      serialization: "advanced",
      env: {},
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const {
      promise: declaration,
      resolve: ready,
      reject: failed,
    } = Promise.withResolvers<Declaration>();
    declaration.catch(() => {});
    const running: Running = {
      hash: source.hash,
      child,
      declaration,
      runs: new Map(),
      sockets: new Map(),
    };
    this.running.set(name, running);
    child.on("message", (raw) => {
      const parsed = childMessageSchema.safeParse(raw);
      if (!parsed.success) {
        this.log(`${name}: malformed message, stopping`);
        this.stop(name);
        return;
      }
      const message = parsed.data;
      if (message.type === "ready") {
        ready(message.declaration);
        return;
      }
      if (message.type === "failed") {
        failed(
          new BoundaryViolation(`${name} failed to load: ${message.error}`),
        );
        this.stop(name);
        return;
      }
      void declaration.then((declared) =>
        this.handle(name, running, declared, message),
      );
    });
    child.on("exit", () => {
      failed(new BoundaryViolation(`${name} exited while loading`));
      if (this.running.get(name) === running) {
        this.stop(name);
      }
    });
    return running;
  }

  private send(running: Running, message: HostMessage): void {
    if (running.child.connected) {
      running.child.send(message);
    }
  }

  private run(
    name: string,
    running: Running,
    declaration: Declaration,
    kind: "cross" | "map",
    payload: unknown,
  ): Promise<unknown> {
    const id = ++this.counter;
    const secrets = Object.fromEntries(
      declaration.secrets.flatMap((secret) => {
        const value = this.sources.secret(secret);
        return value === undefined ? [] : [[secret, value]];
      }),
    );
    const identities = this.sources.identities();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.log(`${name}: timed out, stopping`);
        this.stop(name);
      }, this.timeoutMs);
      running.runs.set(id, {
        resolve(value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.send(running, {
        type: "run",
        id,
        kind,
        payload,
        secrets,
        identities: {
          owner: [...identities.owner],
          trusted: [...identities.trusted],
        },
      });
    });
  }

  private reply(running: Running, id: number, result: Promise<unknown>): void {
    result.then(
      (value) => this.send(running, { type: "reply", id, ok: true, value }),
      (error: unknown) =>
        this.send(running, {
          type: "reply",
          id,
          ok: false,
          value: undefined,
          error: messageOf(error),
        }),
    );
  }

  private declared(
    name: string,
    declaration: Declaration,
    target: string,
  ): void {
    if (!declaration.upstreams.map(originOf).includes(originOf(target))) {
      throw new BoundaryViolation(
        `${name} did not declare upstream ${originOf(target)}`,
      );
    }
  }

  private handle(
    name: string,
    running: Running,
    declaration: Declaration,
    message: Exclude<ChildMessage, { type: "ready" | "failed" }>,
  ): void {
    switch (message.type) {
      case "done": {
        const run = running.runs.get(message.id);
        running.runs.delete(message.id);
        if (message.ok) {
          run?.resolve(message.value);
        } else {
          const error = message.violation
            ? new BoundaryViolation(message.error ?? "refused")
            : new Error(message.error ?? "failed");
          run?.reject(error);
        }
        return;
      }
      case "fetch":
        return this.reply(
          running,
          message.id,
          (async () => {
            this.declared(name, declaration, message.url);
            const response = await this.fetcher(message.url, {
              method: message.init.method,
              headers: message.init.headers,
              ...(message.init.body
                ? { body: Buffer.from(message.init.body) }
                : {}),
              redirect: "manual",
            });
            this.log(
              `${name} ${message.init.method} ${originOf(message.url)} -> ${response.status}`,
            );
            return {
              status: response.status,
              headers: [...response.headers].filter(
                ([header]) => !DROPPED_HEADERS.has(header),
              ),
              body: new Uint8Array(await response.arrayBuffer()),
            };
          })(),
        );
      case "connect":
        return this.reply(
          running,
          message.id,
          this.connect(name, running, declaration, message.upstream),
        );
      case "rotate":
        if (declaration.secrets.includes(message.name)) {
          this.sources.rotate(message.name, message.value);
          this.log(`${name} rotated ${message.name}`);
        } else {
          this.log(`${name} may not rotate ${message.name}`);
        }
        return;
      case "write":
        running.sockets.get(message.stream)?.write(message.chunk);
        return;
      case "end":
        running.sockets.get(message.stream)?.end();
        return;
    }
  }

  private async connect(
    name: string,
    running: Running,
    declaration: Declaration,
    upstream: string,
  ): Promise<number> {
    this.declared(name, declaration, upstream);
    const url = new URL(upstream);
    const port = Number(url.port);
    if (!port) {
      throw new BoundaryViolation(`${upstream} needs an explicit port`);
    }
    const plain = url.protocol === "tcp:";
    const socket = plain
      ? tcpConnect(port, url.hostname)
      : tlsConnect({ host: url.hostname, port, servername: url.hostname });
    await new Promise<void>((resolve, reject) => {
      socket.once(plain ? "connect" : "secureConnect", () => resolve());
      socket.once("error", reject);
    });
    const stream = ++this.counter;
    running.sockets.set(stream, socket);
    this.log(`${name} connected to ${originOf(upstream)}`);
    socket.on("data", (chunk: Buffer) =>
      this.send(running, {
        type: "data",
        stream,
        chunk: new Uint8Array(chunk),
      }),
    );
    socket.on("end", () => this.send(running, { type: "end", stream }));
    socket.on("error", (error) =>
      this.send(running, { type: "error", stream, error: error.message }),
    );
    socket.on("close", () => running.sockets.delete(stream));
    return stream;
  }
}
