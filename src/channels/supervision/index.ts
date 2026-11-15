import { boundSupervisionEvidence } from "../../core/application/index.ts";
import { z } from "zod";
import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { SupervisionReader } from "../../core/application/index.ts";

const nudgeSchema = z.strictObject({
  operationId: z.string().regex(/^[a-zA-Z0-9:_-]{1,160}$/),
  incident: z.string().min(1).max(160),
  ticket: z.string().regex(/^k[0-9]+$/),
  assignment: z.number().int().positive(),
  expectedRevision: z.number().int().nonnegative(),
  expectedRun: z.number().int().positive(),
});
/** Dedicated listener: read plus individually enabled narrow controls only. */
export function supervisionServer(
  reader: SupervisionReader,
  token: string,
): Server {
  if (token.length < 32) {
    throw new Error("Supervision token must have at least 32 characters");
  }
  return createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    response.setHeader("cache-control", "no-store");
    const supplied = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      response.writeHead(401).end("{}");
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    if (
      request.method === "GET" &&
      url.pathname === "/v1/evidence" &&
      reader.evidence
    ) {
      const ticket = url.searchParams.get("ticket") ?? "";
      if (!/^k[0-9]+$/.test(ticket)) {
        response.writeHead(400).end("{}");
        return;
      }
      try {
        const evidence = await reader.evidence(ticket);
        response.end(
          JSON.stringify(evidence ? boundSupervisionEvidence(evidence) : null),
        );
      } catch {
        response.writeHead(503).end('{"error":"unavailable"}');
      }
      return;
    }
    if (
      request.method === "POST" &&
      ["/v1/nudge", "/v1/stop-job", "/v1/interrupt-assignment"].includes(
        url.pathname,
      )
    ) {
      const stopJob = url.pathname === "/v1/stop-job";
      const control =
        url.pathname === "/v1/interrupt-assignment"
          ? reader.interrupt
          : reader.nudge;
      if (stopJob ? !reader.stopJob : !control) {
        response.writeHead(403).end("{}");
        return;
      }
      try {
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of request) {
          bytes += chunk.length;
          if (bytes > 4096) {
            response.writeHead(413).end("{}");
            return;
          }
          chunks.push(Buffer.from(chunk));
        }
        const body: unknown = JSON.parse(
          Buffer.concat(chunks).toString("utf8"),
        );
        if (stopJob) {
          const parsed = nudgeSchema
            .extend({ jobId: z.string().min(1).max(160) })
            .safeParse(body);
          if (!parsed.success || !reader.stopJob) {
            response.writeHead(400).end("{}");
            return;
          }
          response.end(JSON.stringify(await reader.stopJob(parsed.data)));
        } else {
          const parsed = nudgeSchema.safeParse(body);
          if (!parsed.success || !control) {
            response.writeHead(400).end("{}");
            return;
          }
          response.end(JSON.stringify(await control(parsed.data)));
        }
      } catch {
        response.writeHead(503).end('{"error":"unavailable"}');
      }
      return;
    }
    if (request.method !== "GET" || url.pathname !== "/v1/snapshot") {
      response.writeHead(404).end("{}");
      return;
    }
    const cursor = Number(url.searchParams.get("cursor") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 100);
    if (
      !Number.isSafeInteger(cursor) ||
      cursor < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      response.writeHead(400).end("{}");
      return;
    }
    try {
      response.end(JSON.stringify(await reader.snapshot(cursor, limit)));
    } catch {
      response.writeHead(503).end('{"error":"unavailable"}');
    }
  });
}
