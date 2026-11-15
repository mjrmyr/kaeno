import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { SupervisionReader } from "../../core/application/index.ts";

/** Separate listener and credential; deliberately has no owner/control routes. */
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
