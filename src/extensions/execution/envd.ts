import {
  BACKGROUND_CONTEXT,
  withAbortSignal,
} from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { z } from "zod";
import { decode, encode } from "./codec.ts";
import {
  commandRequestSchema,
  ManagedCommandRunner,
  ManagedCommandRejection,
} from "./managed-commands.ts";
import {
  invokeEnvironment,
  invokeHandle,
  type EnvironmentHandle,
} from "./dispatch.ts";
interface Client {
  env: ExecutionEnv;
  handles: Map<
    string,
    EnvironmentHandle & {
      stream?: ServerResponse;
    }
  >;
}
const requestSchema = z.object({
  method: z.string().optional(),
  handle: z.string().optional(),
  args: z.unknown().optional(),
  cwd: z.string().optional(),
  requestId: z.string().optional(),
  aborted: z.boolean().optional(),
});
export class EnvironmentServer {
  readonly server: Server;
  readonly managedCommands = new ManagedCommandRunner();
  private readonly mcp?: {
    call(input: unknown, signal?: AbortSignal): Promise<unknown>;
    close(): Promise<void>;
  };
  private readonly clients = new Map<string, Client>();
  private readonly running = new Map<string, AbortController>();
  private readonly token: string | (() => string);
  private readonly root: string;
  private readonly createEnvironment: (cwd: string) => ExecutionEnv;
  constructor(
    token: string | (() => string),
    createEnvironment: (cwd: string) => ExecutionEnv,
    root = process.cwd(),
    mcp?: EnvironmentServer["mcp"],
  ) {
    this.mcp = mcp;
    this.token = token;
    this.createEnvironment = createEnvironment;
    this.root = root;
    this.server = createServer((req, res) => {
      void this.handleRequest(req, res);
    });
  }
  private clientFor(id: string, cwd: string): Client {
    const existing = this.clients.get(id);
    if (existing) {
      existing.env.cwd = cwd;
      return existing;
    }
    const client: Client = {
      env: this.createEnvironment(cwd),
      handles: new Map(),
    };
    this.clients.set(id, client);
    return client;
  }
  private authorized(header: string | undefined): boolean {
    const token = typeof this.token === "function" ? this.token() : this.token;
    const given = Buffer.from(header ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }
  private async handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    if (req.url === "/healthz") {
      res.writeHead(200).end("ok");
      return;
    }
    if (req.method !== "POST" || !this.authorized(req.headers.authorization)) {
      res.writeHead(401).end();
      return;
    }
    function write(frame: object): void {
      if (!res.writableEnded) {
        res.write(JSON.stringify(frame) + "\n");
      }
    }
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += String(chunk);
        if (
          (req.url === "/mcp" || req.url === "/commands") &&
          Buffer.byteLength(raw) > 1_000_000
        ) {
          throw new Error("Environment request too large");
        }
      }
      const input: unknown = JSON.parse(raw);
      if (req.url === "/commands") {
        // No request AbortController: admitted commands outlive this connection.
        const call = commandRequestSchema.parse(input);
        let result: unknown;
        switch (call.method) {
          case "capabilities":
            result = await this.managedCommands.capabilities();
            break;
          case "start":
            result = await this.managedCommands.start(call.identity, call.spec);
            break;
          case "inspect":
            result = await this.managedCommands.inspect(call.identity);
            break;
          case "output":
            result = await this.managedCommands.output(
              call.identity,
              call.cursor,
            );
            break;
          case "stop":
            result = await this.managedCommands.stop(call.identity);
            break;
        }
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        write({ ret: encode(result) });
        res.end();
        return;
      }
      const body = requestSchema.parse(input);
      const clientId = String(req.headers["x-env-client"] ?? "");
      if (req.url === "/cancel") {
        this.running
          .get(body.requestId ?? "")
          ?.abort(new Error("cancelled by client"));
        res.writeHead(204).end();
        return;
      }
      const abort = new AbortController();
      if (body.aborted) {
        abort.abort(new Error("cancelled by client"));
      }
      const requestId = body.requestId ?? randomUUID();
      this.running.set(requestId, abort);
      res.on("close", () => {
        this.running.delete(requestId);
        if (!res.writableFinished) {
          abort.abort(new Error("client went away"));
        }
      });
      const ctx = withAbortSignal(abort.signal, BACKGROUND_CONTEXT);
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      const args = z.array(z.unknown()).parse(
        decode(body.args ?? [], {
          context: ctx,
          callback: (id) => ({
            invoke: (values) => write({ cb: id, args: encode(values) }),
          }),
        }),
      );
      if (req.url === "/mcp") {
        if (!this.mcp) {
          throw new Error("WORK MCP unavailable in this environment");
        }
        // The route body is the whole MCP call; envd's request envelope fields are not part of it.
        const {
          server,
          name,
          arguments: args,
        } = z
          .object({
            server: z.unknown(),
            name: z.unknown(),
            arguments: z.unknown(),
          })
          .parse(input);
        const result = await this.mcp.call(
          { server, name, arguments: args },
          abort.signal,
        );
        write({ ret: encode(result) });
        res.end();
        return;
      }
      if (req.url === "/cleanup") {
        await this.managedCommands.close();
        await this.mcp?.close();
        const client = this.clients.get(clientId);
        if (client) {
          for (const handle of client.handles.values()) {
            // Recovery: close every handle even when another handle has already failed.
            await handle.object.close(ctx).catch(() => {});
            handle.stream?.end();
          }
          await client.env.cleanup(ctx);
          this.clients.delete(clientId);
        }
        write({ ret: encode(undefined) });
        res.end();
        return;
      }
      if (req.url !== "/call" && req.url !== "/handle") {
        throw new Error(`Unknown route: ${req.url}`);
      }
      const client = this.clientFor(clientId, body.cwd ?? this.root);
      const method = z.string().parse(body.method);
      if (req.url === "/handle") {
        const handle = client.handles.get(body.handle ?? "");
        if (!handle) {
          throw new Error(`Unknown handle: ${body.handle}`);
        }
        const result = await invokeHandle(handle, method, args, ctx);
        if (method === "close") {
          handle.stream?.end();
        }
        write({ ret: encode(result) });
        res.end();
        return;
      }
      const { result, handle } = await invokeEnvironment(
        client.env,
        method,
        args,
        ctx,
      );
      if (handle) {
        const id = randomUUID();
        const watching = handle.kind === "fileWatcher";
        client.handles.set(id, {
          ...handle,
          stream: watching ? res : undefined,
        });
        const mode =
          handle.kind === "fileWatcher" ? handle.object.mode : undefined;
        write({
          ret: { ok: true, value: { $h: { id, kind: handle.kind, mode } } },
        });
        if (watching) {
          res.on("close", () => {
            void handle.object.close(BACKGROUND_CONTEXT).catch(() => {});
          });
          return;
        }
      } else {
        write({ ret: encode(result) });
      }
      res.end();
    } catch (error) {
      // Recovery: report an operation failure over the protocol instead of crashing the request loop.
      if (!res.headersSent) {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
      }
      write({
        err:
          error instanceof ManagedCommandRejection
            ? {
                $commandRejected: error.message,
                notAdmitted: error.notAdmitted,
              }
            : encode(error instanceof Error ? error : new Error(String(error))),
      });
      res.end();
    }
  }
}
