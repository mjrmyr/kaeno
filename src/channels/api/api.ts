import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { z } from "zod";
import {
  recall,
  policyChangeSchema,
  policyModeSchema,
  type Kaeno,
} from "../../core/application/index.ts";
import type { MemoryAccess, RoutineAccess } from "./ports.ts";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let raw = "";
  for await (const chunk of req) {
    raw += String(chunk);

    if (Buffer.byteLength(raw) > 1_000_000) {
      throw new Error("Body too large");
    }
  }
  return JSON.parse(raw);
}

export class ApiServer {
  readonly server: Server;
  /** Every route but `/healthz` needs `Authorization: Bearer <token>`. Routes of an omitted feature answer 404. */
  constructor(
    core: Kaeno,
    token: string,
    features: { memory?: MemoryAccess; routines?: RoutineAccess } = {},
  ) {
    const { memory, routines } = features;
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

        if (
          req.method === "GET" &&
          [
            "/v1/policies",
            "/v1/policies/changes",
            "/v1/policies/decisions",
          ].includes(url.pathname)
        ) {
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const limit = Number(url.searchParams.get("limit") ?? 5);
          if (
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 10
          ) {
            throw new Error("Policy page bounds are offset>=0, limit1–10");
          }
          const state = await core.router.policies(BACKGROUND_CONTEXT);
          let items: unknown[];
          if (url.pathname.endsWith("/changes")) {
            items = Object.values(state.proposals).toSorted((left, right) =>
              left.id.localeCompare(right.id),
            );
          } else if (url.pathname.endsWith("/decisions")) {
            items = Object.values(state.decisions).toSorted(
              (left, right) =>
                right.at - left.at || left.trigger.localeCompare(right.trigger),
            );
          } else {
            items = Object.values(state.policies).toSorted((left, right) =>
              left.rule.id.localeCompare(right.rule.id),
            );
          }
          return json(200, {
            items: items.slice(offset, offset + limit),
            total: items.length,
            ...(offset + limit < items.length
              ? { nextOffset: offset + limit }
              : {}),
            execution: core.router.proactiveProfile(),
          });
        }
        if (req.method === "POST" && url.pathname === "/v1/policies/changes") {
          const input = policyChangeSchema.parse(await readJson(req));
          return json(
            201,
            await core.harness.commit(
              (tx) => core.router.proposePolicy(tx, input),
              BACKGROUND_CONTEXT,
            ),
          );
        }
        const policyDecision =
          /^\/v1\/policies\/changes\/([A-Za-z0-9_.:-]{1,200})\/(approve|reject)$/.exec(
            url.pathname,
          );
        if (req.method === "POST" && policyDecision) {
          return json(
            200,
            await core.harness.commit(
              (tx) =>
                policyDecision[2] === "approve"
                  ? core.router.approvePolicy(tx, policyDecision[1])
                  : core.router.rejectPolicy(tx, policyDecision[1]),
              BACKGROUND_CONTEXT,
            ),
          );
        }
        const policyMode =
          /^\/v1\/policies\/([A-Za-z0-9_.:-]{1,200})\/mode$/.exec(url.pathname);
        if (req.method === "POST" && policyMode) {
          const input = policyModeSchema.parse({
            ...z
              .object({ expectedRevision: z.number(), mode: z.string() })
              .strict()
              .parse(await readJson(req)),
            rule: policyMode[1],
          });
          const result = await core.harness.commit(
            (tx) => core.router.setPolicyMode(tx, input),
            BACKGROUND_CONTEXT,
          );
          await core.router.abortWorks(result.works, BACKGROUND_CONTEXT);
          return json(200, result.policy);
        }

        if (req.method === "GET" && url.pathname === "/v1/tickets") {
          const all = url.searchParams.get("all") === "true";
          return json(
            200,
            await core.router.listTickets(BACKGROUND_CONTEXT, all),
          );
        }
        const ticket =
          /^\/v1\/tickets\/(k[0-9]{1,15})(\/(?:stop|resume))?$/.exec(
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
        if (ticket && req.method === "POST" && ticket[2] === "/resume") {
          const resumed = await core.harness.commit(
            (tx) => core.router.resumeTicket(tx, ticket[1]),
            BACKGROUND_CONTEXT,
          );
          return json(resumed ? 202 : 409, { resumed });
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
        // Changes Kaeno proposed: only an owner decision here applies them.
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

        // Owner edits from this API are not turns: they change memory directly, like a settings page.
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
              [
                "memory_version_conflict",
                "admission_version_conflict",
              ].includes(String(error.code))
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
