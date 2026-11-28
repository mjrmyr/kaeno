import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
} from "node:http";
import { z } from "zod";
import type { Tx } from "@earendil-works/pi-durable";
import type { Kaeno, TriggerDraft } from "../../core/application/index.ts";

export interface WebhookEvent {
  id: string;
  threads: string[];
  actor: string;
  text: string;
  closes: boolean;
  context?: unknown;
}
export interface WebhookAdapter {
  read(headers: IncomingHttpHeaders, body: Buffer): WebhookEvent | null;
}
export type WebhookTrust = "all" | { actors: readonly string[] };
export interface WebhookSource {
  name: string;
  adapter: WebhookAdapter;
  admit(
    tx: Tx,
    event: WebhookEvent,
    draft: Omit<TriggerDraft, "authority">,
  ): Promise<TriggerDraft | null>;
}

export class WebhookUnauthorized extends Error {}

export function rejectWebhook(message: string): never {
  throw new WebhookUnauthorized(message);
}

export const genericEventSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9:_.-]{1,200}$/),
    thread: z.string().regex(/^[A-Za-z0-9:_./#-]{1,200}$/),
    actor: z.string().min(1).max(200),
    text: z.string().trim().min(1).max(16000),
    closes: z.boolean().default(false),
  })
  .strict();

export function signed(header: unknown, secret: string, body: Buffer): boolean {
  if (typeof header !== "string") {
    return false;
  }
  const given = Buffer.from(header);
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  );
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function genericAdapter(secret: string): WebhookAdapter {
  return {
    read(headers, body) {
      if (!signed(headers["x-kaeno-signature-256"], secret, body)) {
        throw new WebhookUnauthorized("Invalid signature");
      }
      const { thread, ...event } = genericEventSchema.parse(
        JSON.parse(body.toString("utf8")),
      );
      return { ...event, threads: [thread] };
    },
  };
}

export function trusted(trust: WebhookTrust): WebhookSource["admit"] {
  return async (_tx, _event, draft) => ({
    ...draft,
    authority:
      trust === "all" || trust.actors.includes(draft.actor) ? "system" : "none",
  });
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) {
      throw new Error("Body too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export class WebhookServer {
  readonly server: Server;
  constructor(core: Kaeno, sources: readonly WebhookSource[]) {
    const byName = new Map(sources.map((source) => [source.name, source]));
    this.server = createServer(async (req, res) => {
      function json(status: number, value: unknown) {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      }
      try {
        const name = /^\/hooks\/([a-z0-9-]{1,40})$/.exec(
          new URL(req.url ?? "/", "http://localhost").pathname,
        )?.[1];
        const source = name === undefined ? undefined : byName.get(name);
        if (req.method !== "POST" || !source) {
          return json(404, { error: "Not found" });
        }
        const body = await readBody(req);
        let event: WebhookEvent | null;
        try {
          event = source.adapter.read(req.headers, body);
        } catch (error) {
          if (error instanceof WebhookUnauthorized) {
            return json(401, { error: error.message });
          }
          throw error;
        }
        if (!event) {
          return json(202, { ignored: true });
        }
        const { id, actor, text, closes } = event;
        const threads = event.threads.map(
          (thread) => `${source.name}:${thread}`,
        );
        const { received, agentRuns } = await core.harness.commit(
          async (tx) => {
            const prepared = await source.admit(tx, event, {
              key: `${source.name}:${id}`,
              source: source.name,
              threads,
              actor,
              content: text,
            });
            if (!prepared) {
              return { received: null, agentRuns: [] };
            }
            const result = await core.router.receive(tx, prepared);
            const agentRuns = [];
            if (closes && !result.duplicate) {
              for (const thread of prepared.threads) {
                agentRuns.push(...(await core.router.closeThread(tx, thread)));
              }
            }
            return { received: result, agentRuns };
          },
          BACKGROUND_CONTEXT,
        );
        await core.router.abortAgentRuns(agentRuns, BACKGROUND_CONTEXT);
        if (!received) {
          return json(202, { ignored: true });
        }
        return json(202, {
          trigger: received.id,
          duplicate: received.duplicate,
        });
      } catch (error) {
        if (!res.headersSent) {
          json(400, {
            error: error instanceof Error ? error.message : "Bad request",
          });
        }
      }
    });
  }
}
