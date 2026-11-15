import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { WatchdogStore } from "./store.ts";

/** Explicit capability result: absence of a native safe owner is not repair permission. */
export const capabilities = {
  version: 1,
  observation: { kind: "available" },
  journalEvidence: {
    kind: "available",
    description:
      "bounded redacted owner/frozen-rule goal and current Assignment report claims/activity",
  },
  verifiedProgressEvidence: {
    kind: "source-dependent",
    reason:
      "CLI supplies bounded native managed-command/dependency state and last acknowledged publication revisions. These are not proof of test correctness, current remote state or exhaustive workspace coverage. Missing source facts remain unknown; report claims are never promoted.",
  },
  nudge: {
    kind: "opt-in",
    description: "fixed diagnostic, exact Assignment/revision/run fence",
  },
  stopJob: {
    kind: "opt-in",
    description: "main exact managed-job cancellation intent only",
  },
  interruptAssignment: {
    kind: "opt-in",
    description:
      "Main native exact Assignment/revision/run interruption intent, disabled by default. Descendant/job and strict root suspend witnesses gate owner-only explicit resume; ticket and root workspace are retained. Watchdog does not automatically invoke it.",
  },
  restartHost: {
    kind: "unavailable",
    reason:
      "No deterministic narrow infrastructure adapter, corroborating probe or bounded restart receipt implemented.",
  },
} as const;
/** Independent authenticated read-only operator surface. It never proxies control. */
function page(items: unknown[], offset: number): string {
  const bounded: unknown[] = [];
  for (const item of items) {
    if (Buffer.byteLength(JSON.stringify([...bounded, item])) > 128_000) {
      break;
    }
    bounded.push(item);
  }
  return JSON.stringify({
    items: bounded,
    nextOffset: offset + bounded.length,
  });
}
export function diagnosticServer(store: WatchdogStore, token: string): Server {
  if (token.length < 32) {
    throw new Error("Diagnostic token must be at least 32 characters");
  }
  return createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.setHeader("cache-control", "no-store");
    const expected = Buffer.from(`Bearer ${token}`);
    const supplied = Buffer.from(request.headers.authorization ?? "");
    if (
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied)
    ) {
      response.writeHead(401).end("{}");
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405).end("{}");
      return;
    }
    const url = new URL(request.url ?? "/", "http://localhost");
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    ) {
      response.writeHead(400).end("{}");
      return;
    }
    try {
      switch (url.pathname) {
        case "/v1/capabilities":
          response.end(JSON.stringify(capabilities));
          return;
        case "/v1/incidents":
          response.end(page(store.list(limit, offset), offset));
          return;
        case "/v1/assessments":
          response.end(page(store.assessmentReceipts(limit, offset), offset));
          return;
        case "/v1/actions":
          response.end(page(store.actions(limit, offset), offset));
          return;
        default:
          response.writeHead(404).end("{}");
      }
    } catch {
      response.writeHead(503).end('{"error":"unavailable"}');
    }
  });
}
