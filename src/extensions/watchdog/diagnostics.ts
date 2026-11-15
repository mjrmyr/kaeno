import {
  SUPERVISION_DIAGNOSTIC_BYTES,
  jsonBytes,
} from "../../core/application/index.ts";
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
function page<T>(
  items: T[],
  offset: number,
  detail?: (item: T) => string,
): string {
  const bounded: unknown[] = [];
  let omittedItems = 0;
  function envelope() {
    return {
      items: bounded,
      nextOffset: offset + bounded.length,
      coverage: {
        truncated: omittedItems > 0 || bounded.length < items.length,
        omittedItems,
      },
    };
  }
  for (const item of items) {
    bounded.push(item);
    if (jsonBytes(envelope()) > SUPERVISION_DIAGNOSTIC_BYTES) {
      bounded.pop();
      if (bounded.length) {
        break;
      }
      // Retained receipt is immutable. An explicit diagnostic-only marker consumes its offset.
      bounded.push({
        truncated: true,
        sourceOffset: offset,
        reason: "record-exceeds-response-byte-budget",
        detail: detail?.(item),
      });
      omittedItems++;
      break;
    }
  }
  return JSON.stringify(envelope());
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
        case "/v1/assessment-detail": {
          const receipt = url.searchParams.get("receipt") ?? "";
          const start = Number(url.searchParams.get("start") ?? 0);
          if (
            !Number.isSafeInteger(start) ||
            start < 0 ||
            receipt.length > 300
          ) {
            response.writeHead(400).end("{}");
            return;
          }
          const text = store.assessmentReceiptText(receipt);
          if (text === undefined) {
            response.writeHead(404).end("{}");
            return;
          }
          // Code-point offsets: concatenate chunks then JSON.parse to recover exact stored JSON.
          const points = Array.from(text);
          const chunk = points.slice(start, start + 8000).join("");
          response.end(
            JSON.stringify({
              receipt,
              encoding: "json-text-codepoints",
              chunk,
              nextStart: start + 8000 < points.length ? start + 8000 : null,
              totalCodepoints: points.length,
            }),
          );
          return;
        }
        case "/v1/assessments":
          response.end(
            page(store.assessmentReceipts(limit, offset), offset, (item) => {
              return `/v1/assessment-detail?receipt=${encodeURIComponent(`${item.key}:${item.generation}`)}&start=0`;
            }),
          );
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
