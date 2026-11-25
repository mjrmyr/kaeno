import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { z } from "zod";
import { recall, type Kaeno } from "../../core/application/index.ts";
import type {
  BoundaryAccess,
  EgressAccess,
  MemoryAccess,
  ProposalAccess,
  RoutineAccess,
  WebhookSecretAccess,
} from "./ports.ts";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

async function readText(
  req: IncomingMessage,
  limit = 1_000_000,
): Promise<string> {
  let raw = "";
  for await (const chunk of req) {
    raw += String(chunk);

    if (Buffer.byteLength(raw) > limit) {
      throw new Error("Body too large");
    }
  }
  return raw;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  return JSON.parse(await readText(req));
}

export class ApiServer {
  readonly server: Server;
  constructor(
    core: Kaeno,
    token: string,
    features: {
      memory?: MemoryAccess;
      routines?: RoutineAccess;
      egress?: EgressAccess;
      webhooks?: WebhookSecretAccess;
      boundaries?: BoundaryAccess;
      proposals?: ProposalAccess;
    } = {},
  ) {
    const { memory, routines, egress, webhooks, boundaries, proposals } =
      features;
    const expected = digest(`Bearer ${token}`);
    this.server = createServer(async (req, res) => {
      function json(status: number, value: unknown) {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      }

      try {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (req.method === "GET" && url.pathname === "/healthz") {
          return json(200, { ok: true });
        }
        if (
          !timingSafeEqual(digest(req.headers.authorization ?? ""), expected)
        ) {
          return json(401, {
            error: "Unauthorized: send Kaeno's token as a bearer token",
          });
        }

        if (req.method === "GET" && url.pathname === "/v1/tickets") {
          const all = url.searchParams.get("all") === "true";
          return json(
            200,
            await core.router.listTickets(BACKGROUND_CONTEXT, all),
          );
        }
        const ticket = /^\/v1\/tickets\/(k[0-9]{1,15})(\/stop)?$/.exec(
          url.pathname,
        );
        if (ticket && req.method === "GET" && !ticket[2]) {
          return json(200, {
            ticket: await core.router.ticket(ticket[1], BACKGROUND_CONTEXT),
            recall: await recall(
              core.router,
              ticket[1],
              0,
              4000,
              BACKGROUND_CONTEXT,
            ),
          });
        }
        if (ticket && req.method === "POST" && ticket[2]) {
          const works = await core.harness.commit(
            (tx) =>
              core.router.stopTicket(
                tx,
                ticket[1],
                "owner",
                "stopped by the owner",
              ),
            BACKGROUND_CONTEXT,
          );
          await core.router.abortWorks(works, BACKGROUND_CONTEXT);
          return json(202, { stopped: ticket[1] });
        }
        if (req.method === "POST" && url.pathname === "/v1/router/compact") {
          await core.router.compact(BACKGROUND_CONTEXT);
          return json(202, { compacting: true });
        }

        if (routines && url.pathname === "/v1/routines") {
          if (req.method === "GET") {
            return json(200, await routines.describe(Date.now()));
          }
          if (req.method === "POST") {
            return json(201, routines.create(await readJson(req)));
          }
        }
        if (
          routines &&
          req.method === "GET" &&
          url.pathname === "/v1/routines/changes"
        ) {
          return json(200, routines.changes());
        }
        const decision = routines
          ? /^\/v1\/routines\/changes\/(c[0-9]{1,20})\/(approve|reject)$/.exec(
              url.pathname,
            )
          : null;
        if (routines && decision && req.method === "POST") {
          return json(
            200,
            decision[2] === "approve"
              ? routines.approve(decision[1])
              : routines.reject(decision[1]),
          );
        }
        const routine = routines
          ? /^\/v1\/routines\/([0-9]{1,15})(\/run)?$/.exec(url.pathname)
          : null;
        if (routines && routine) {
          const routineId = Number(routine[1]);
          if (routine[2] && req.method === "POST") {
            return json(202, { workId: await routines.runNow(routineId) });
          }
          if (!routine[2] && req.method === "PUT") {
            return routines.replace(routineId, await readJson(req))
              ? json(200, { id: routineId })
              : json(404, { error: "Not found" });
          }
          if (!routine[2] && req.method === "DELETE") {
            return json(200, {
              id: routineId,
              removed: routines.remove(routineId),
            });
          }
          return json(404, { error: "Not found" });
        }

        if (egress && req.method === "GET" && url.pathname === "/v1/egress") {
          return json(200, egress.describe());
        }
        const endpoint = egress
          ? /^\/v1\/egress\/([a-z0-9-]{1,63})$/.exec(url.pathname)
          : null;
        if (egress && endpoint) {
          if (req.method === "PUT") {
            return json(200, egress.put(endpoint[1], await readJson(req)));
          }
          if (req.method === "DELETE") {
            return json(200, {
              name: endpoint[1],
              removed: egress.remove(endpoint[1]),
            });
          }
          return json(404, { error: "Not found" });
        }

        if (boundaries) {
          if (req.method === "GET" && url.pathname === "/v1/boundaries") {
            return json(200, boundaries.listBoundaries());
          }
          if (req.method === "GET" && url.pathname === "/v1/secrets") {
            return json(200, boundaries.listSecretNames());
          }
          if (url.pathname === "/v1/identities") {
            if (req.method === "GET") {
              return json(200, boundaries.readIdentities());
            }
            if (req.method === "PUT") {
              return json(200, boundaries.putIdentities(await readJson(req)));
            }
            return json(404, { error: "Not found" });
          }
          const resource =
            /^\/v1\/(boundaries|secrets)\/([a-z0-9][a-z0-9-]{0,62})$/.exec(
              url.pathname,
            );
          if (resource?.[1] === "boundaries" && resource[2]) {
            if (req.method === "PUT") {
              return json(
                200,
                boundaries.putBoundary(
                  resource[2],
                  await readText(req, 262_144),
                ),
              );
            }
            if (req.method === "DELETE") {
              return json(200, {
                name: resource[2],
                removed: boundaries.removeBoundary(resource[2]),
              });
            }
            return json(404, { error: "Not found" });
          }
          if (resource?.[1] === "secrets" && resource[2]) {
            if (req.method === "PUT") {
              return json(
                200,
                boundaries.putSecret(resource[2], await readJson(req)),
              );
            }
            if (req.method === "DELETE") {
              return json(200, {
                name: resource[2],
                removed: boundaries.removeSecret(resource[2]),
              });
            }
            return json(404, { error: "Not found" });
          }
        }

        if (proposals) {
          if (req.method === "GET" && url.pathname === "/v1/proposals") {
            return json(200, proposals.listProposals());
          }
          const proposal =
            /^\/v1\/proposals\/([a-z0-9][a-z0-9-]{0,62})(\/approve)?$/.exec(
              url.pathname,
            );
          const name = proposal?.[1];
          if (name && proposal[2] && req.method === "POST") {
            return json(
              200,
              proposals.approveProposal(name, await readJson(req)),
            );
          }
          if (name && !proposal[2] && req.method === "GET") {
            const review = await proposals.reviewProposal(name);
            return review
              ? json(200, review)
              : json(404, { error: `No proposal for ${name}` });
          }
          if (name && !proposal[2] && req.method === "DELETE") {
            return json(200, {
              name,
              rejected: proposals.rejectProposal(name),
            });
          }
          if (name) {
            return json(404, { error: "Not found" });
          }
        }

        if (
          webhooks &&
          req.method === "GET" &&
          url.pathname === "/v1/webhooks"
        ) {
          return json(200, webhooks.describe());
        }
        const hook = webhooks
          ? /^\/v1\/webhooks\/([a-z0-9-]{1,40})$/.exec(url.pathname)
          : null;
        if (webhooks && hook) {
          if (req.method === "PUT") {
            return json(200, webhooks.put(hook[1], await readJson(req)));
          }
          if (req.method === "DELETE") {
            return json(200, {
              source: hook[1],
              removed: webhooks.remove(hook[1]),
            });
          }
          return json(404, { error: "Not found" });
        }

        if (memory && req.method === "GET" && url.pathname === "/v1/memory") {
          const query = z
            .object({
              kind: z.enum(["preference", "memory"]).optional(),
              cursor: z.string().max(4000).optional(),
              limit: z.coerce.number().int().min(1).max(100).optional(),
            })
            .parse(
              Object.fromEntries(
                [...url.searchParams].filter(([key]) => key !== "query"),
              ),
            );
          const search = url.searchParams.get("query");
          return json(
            200,
            search === null ? memory.list(query) : memory.search(search, query),
          );
        }

        const entry = memory
          ? /^\/v1\/memory\/(m[0-9]{1,20})$/.exec(url.pathname)
          : null;
        if (memory && entry) {
          const memoryId = entry[1];
          if (req.method === "GET") {
            const options = z
              .object({
                offset: z.coerce.number().int().min(0).optional(),
                maxChars: z.coerce.number().int().min(2).max(8000).optional(),
                version: z.coerce.number().int().min(1).optional(),
              })
              .strict()
              .parse(Object.fromEntries(url.searchParams));
            const found = memory.get(
              memoryId,
              options.offset,
              options.maxChars,
              options.version,
            );
            return found ? json(200, found) : json(404, { error: "Not found" });
          }
          if (req.method === "PUT") {
            const content = z
              .object({
                title: z.string().max(200).optional(),
                text: z.string().min(1).max(500000),
                alwaysActive: z.boolean().optional(),
                expectedVersion: z.number().int().min(1),
              })
              .strict()
              .parse(await readJson(req));
            const updated = memory.update(memoryId, content);
            return updated
              ? json(200, { id: memoryId })
              : json(404, { error: "Not found" });
          }
          if (req.method === "DELETE") {
            const removed = memory.remove(memoryId);
            return json(200, { id: memoryId, removed });
          }
          return json(404, { error: "Not found" });
        }

        const match =
          /^\/v1\/threads\/([A-Za-z0-9:_.-]{1,200})\/(turn|abort|stop|reset|replies)$/.exec(
            url.pathname,
          );

        if (
          !match ||
          (match[2] === "replies"
            ? req.method !== "GET"
            : req.method !== "POST")
        ) {
          return json(404, { error: "Not found" });
        }

        let input: { text: string; requestId: string } | undefined;
        if (match[2] === "turn") {
          input = z
            .object({
              text: z.string().trim().min(1),
              requestId: z.string().regex(/^[A-Za-z0-9:_.-]{8,200}$/),
            })
            .parse(await readJson(req));

          if (
            ["__proto__", "constructor", "prototype"].includes(
              input.requestId,
            ) ||
            /^(reply|ack|unrouted):/.test(input.requestId)
          ) {
            throw new Error("Invalid requestId");
          }
        }

        const after = Number(url.searchParams.get("after") ?? 0);
        if (
          match[2] === "replies" &&
          (!Number.isSafeInteger(after) || after < 0)
        ) {
          throw new Error("Invalid reply cursor");
        }

        const thread = match[1];
        if (match[2] === "replies") {
          return json(
            200,
            await core.router.readReplies(thread, after, BACKGROUND_CONTEXT),
          );
        }
        if (match[2] === "reset") {
          await core.router.compact(BACKGROUND_CONTEXT);
          return json(202, { compacting: true });
        }
        if (!input) {
          const works = await core.harness.commit(
            async (tx) => (await core.router.stopAll(tx, thread)).works,
            BACKGROUND_CONTEXT,
          );
          await core.router.abortWorks(works, BACKGROUND_CONTEXT);
          return json(202, { stopped: works.length });
        }
        const message = input;
        const received = await core.harness.commit(
          (tx) =>
            core.router.receive(tx, {
              key: `http:${thread}:${message.requestId}`,
              source: thread.startsWith("pi:") ? "pi" : "http",
              threads: [thread],
              actor: "http",
              authority: "owner",
              content: message.text,
              requestId: message.requestId,
            }),
          BACKGROUND_CONTEXT,
        );
        return json(202, { trigger: received.id });
      } catch (error) {
        if (!res.destroyed) {
          json(
            error instanceof Error &&
              "code" in error &&
              error.code === "memory_version_conflict"
              ? 409
              : 400,
            {
              error: error instanceof Error ? error.message : "Bad request",
            },
          );
        }
      }
    });
  }
}
