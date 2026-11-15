import type { SupervisionEvidence } from "./index.ts";

/** Whole serialized JSON response budgets, in UTF-8 bytes (including envelopes). */
export const SUPERVISION_EVIDENCE_BYTES = 64_000;
export const SUPERVISION_DIAGNOSTIC_BYTES = 128_000;
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** Projection only: never rewrite provenance or turn a partial fact into a new fact. */
export function boundSupervisionEvidence(
  source: SupervisionEvidence,
): SupervisionEvidence | null {
  const coverage = {
    scope: "bounded-journal-and-native" as const,
    truncated: source.coverage?.truncated ?? false,
    omittedCards: source.coverage?.omittedCards ?? 0,
    goalTruncated: source.coverage?.goalTruncated ?? false,
  };
  const result: SupervisionEvidence = { ...source, evidence: [], coverage };
  // Identity/goal cannot be safely represented: explicit unavailable, not implicit body loss.
  if (jsonBytes(result) > SUPERVISION_EVIDENCE_BYTES) {
    return null;
  }
  const native = source.evidence.filter((card) =>
    ["artifact", "dependency", "test"].includes(card.kind),
  );
  const journal = source.evidence.filter((card) => !native.includes(card));
  for (const card of [...native, ...journal]) {
    result.evidence.push(card);
    if (
      result.evidence.length > 40 ||
      // Reserve enough envelope space for the final omitted-card count and flag.
      jsonBytes(result) > SUPERVISION_EVIDENCE_BYTES - 32
    ) {
      result.evidence.pop();
      coverage.omittedCards++;
      coverage.truncated = true;
    }
  }
  return result;
}
