import { DatabaseSync } from "node:sqlite";
import type { Server } from "node:http";
import { expect, it } from "vitest";
import { supervisionServer } from "../../src/channels/supervision/index.ts";
import {
  diagnosticServer,
  WatchdogStore,
} from "../../src/extensions/watchdog/index.ts";
import {
  windowSchema,
  validateAssessment,
} from "../../src/extensions/watchdog/index.ts";
import {
  SUPERVISION_EVIDENCE_BYTES,
  SUPERVISION_DIAGNOSTIC_BYTES,
  type SupervisionEvidence,
} from "../../src/core/application/index.ts";
import { boundedText } from "../../src/host/supervision-transport.ts";

const token = "t".repeat(40);
const headers = { authorization: `Bearer ${token}` };
async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("No address");
  }
  return `http://127.0.0.1:${address.port}`;
}
async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
function fixture(summary: string): SupervisionEvidence {
  return {
    ticket: "k1",
    assignment: 1,
    executionRevision: 0,
    activeRun: 1,
    observedAt: 1,
    watermark: 1,
    goal: "Owner: preserve 原始 goal",
    waitingOn: "unknown",
    evidence: Array.from({ length: 40 }, (_, sequence) => ({
      ref: `journal:${sequence}`,
      kind: "claim",
      summary,
    })),
  };
}
for (const summary of ["界".repeat(1000), '\u0000\n"\\'.repeat(250)]) {
  it("bounds actual evidence HTTP JSON bytes, retaining goal/native provenance with honest coverage", async () => {
    let source = fixture(summary);
    source.evidence.push({
      ref: "native:ack",
      kind: "artifact",
      summary: "Native acknowledged revision abc; remote state unknown",
    });
    const server = supervisionServer(
      {
        evidence: async () => source,
        snapshot: async () => {
          throw new Error("unused");
        },
      },
      token,
    );
    const origin = await listen(server);
    try {
      const text = await boundedText(
        await fetch(`${origin}/v1/evidence?ticket=k1`, { headers }),
        SUPERVISION_EVIDENCE_BYTES,
      );
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
        SUPERVISION_EVIDENCE_BYTES,
      );
      const parsed = windowSchema.parse(JSON.parse(text));
      expect(parsed.goal).toBe(source.goal);
      expect(parsed.evidence[0]).toEqual(source.evidence.at(-1));
      expect(parsed.evidence.length).toBeGreaterThan(1);
      expect(parsed.coverage).toMatchObject({ truncated: true });
      expect(parsed.coverage?.omittedCards).toBe(
        source.evidence.length - parsed.evidence.length,
      );
      expect(source.evidence).toHaveLength(41);
      const after = { ...parsed, observedAt: 2, watermark: 2 };
      expect(
        validateAssessment(
          {
            verdict: "healthy",
            evidence: [{ ref: "native:ack", observation: "ack" }],
            explanation: "ok",
            suggestedAction: "none",
          },
          [parsed, after],
        ).verdict,
      ).toBe("unknown");
      source = { ...source, goal: "界".repeat(70_000) };
      expect(
        JSON.parse(
          await boundedText(
            await fetch(`${origin}/v1/evidence?ticket=k1`, { headers }),
            SUPERVISION_EVIDENCE_BYTES,
          ),
        ),
      ).toBeNull();
    } finally {
      await close(server);
    }
  });
}
it("diagnostic HTTP pages include the full envelope budget and exact immutable receipt continuations", async () => {
  const db = new DatabaseSync(":memory:");
  const store = new WatchdogStore(db);
  store.assessmentReceipts();
  const session = {
    key: "k1:1",
    generation: 1,
    leaseUntil: 0,
    nextAttempt: 0,
    budgetReserved: true,
    windows: [fixture("界".repeat(1000)), fixture('\u0000\n"\\'.repeat(250))],
    assessment: {
      verdict: "unknown",
      evidence: [{ ref: "journal:0", observation: "cited original" }],
      explanation: "missing coverage",
      suggestedAction: "none",
    },
  };
  const exact = JSON.stringify(session);
  db.prepare("INSERT INTO watchdog_assessment_receipts VALUES (?,?)").run(
    "k1:1:1",
    exact,
  );
  const server = diagnosticServer(store, token);
  const origin = await listen(server);
  try {
    expect(
      (await fetch(`${origin}/v1/assessment-detail?receipt=k1:1:1`)).status,
    ).toBe(401);
    const text = await boundedText(
      await fetch(`${origin}/v1/assessments`, { headers }),
      SUPERVISION_DIAGNOSTIC_BYTES,
    );
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
      SUPERVISION_DIAGNOSTIC_BYTES,
    );
    const page = JSON.parse(text);
    expect(page).toMatchObject({
      nextOffset: 1,
      coverage: { truncated: true, omittedItems: 1 },
      items: [{ truncated: true }],
    });
    let url: string | null = page.items[0].detail;
    let recovered = "";
    while (url) {
      const partText = await boundedText(
        await fetch(new URL(url, origin), { headers }),
        SUPERVISION_DIAGNOSTIC_BYTES,
      );
      expect(Buffer.byteLength(partText)).toBeLessThanOrEqual(
        SUPERVISION_DIAGNOSTIC_BYTES,
      );
      const part = JSON.parse(partText);
      recovered += part.chunk;
      url =
        part.nextStart === null
          ? null
          : `/v1/assessment-detail?receipt=${encodeURIComponent(part.receipt)}&start=${part.nextStart}`;
    }
    expect(recovered).toBe(exact);
    expect(JSON.parse(recovered)).toEqual(session);
    expect(store.assessmentReceiptText("k1:1:1")).toBe(exact);
    expect(
      await (
        await fetch(`${origin}/v1/assessments?offset=1`, { headers })
      ).json(),
    ).toMatchObject({ items: [], nextOffset: 1 });
  } finally {
    await close(server);
    db.close();
  }
});
