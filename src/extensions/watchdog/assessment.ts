import { z } from "zod";
import type { WatchdogStore } from "./store.ts";

// No raw tool output: hashes identify repetition, not its meaning. Claims are not proof.
export const evidenceSchema = z.strictObject({
  ref: z.string().min(1).max(160),
  kind: z.enum([
    "tool-success",
    "tool-failure",
    "artifact",
    "test",
    "dependency",
    "claim",
    "activity",
  ]),
  summary: z.string().max(1000),
});
export const windowSchema = z.strictObject({
  ticket: z.string().regex(/^k[0-9]+$/),
  assignment: z.number().int().positive(),
  executionRevision: z.number().int().nonnegative(),
  activeRun: z.number().int().positive().nullable().default(null),
  observedAt: z.number().int().nonnegative(),
  watermark: z.number().int().nonnegative(),
  goal: z.string().max(2000),
  coverage: z
    .strictObject({
      scope: z.literal("bounded-journal-and-native"),
      truncated: z.boolean(),
      omittedCards: z.number().int().nonnegative(),
      goalTruncated: z.boolean(),
    })
    .optional(),
  waitingOn: z.enum([
    "owner",
    "children",
    "job",
    "provider",
    "capacity",
    "unknown",
  ]),
  evidence: z.array(evidenceSchema).max(40),
});
export type EvidenceWindow = z.infer<typeof windowSchema>;
export const assessmentSchema = z.strictObject({
  verdict: z.enum(["healthy", "waiting", "stalled", "drifting", "unknown"]),
  evidence: z
    .array(
      z.strictObject({
        ref: z.string().max(160),
        observation: z.string().max(1000),
      }),
    )
    .max(12),
  explanation: z.string().min(1).max(2000),
  suggestedAction: z.enum([
    "none",
    "nudge",
    "stop-job",
    "interrupt-assignment",
    "escalate",
  ]),
});
export type Assessment = z.infer<typeof assessmentSchema>;
export function unknownAssessment(reason: string): Assessment {
  return {
    verdict: "unknown",
    evidence: [],
    explanation: reason,
    suggestedAction: "none",
  };
}
/** Validate model output as untrusted data, including references to BOTH actual windows. */
export function validateAssessment(
  raw: unknown,
  windows: [EvidenceWindow, EvidenceWindow],
): Assessment {
  const parsed = assessmentSchema.safeParse(raw);
  if (!parsed.success) {
    return unknownAssessment("Invalid typed assessment; no action authorized.");
  }
  const value = parsed.data;
  const [before, after] = windows;
  const refs = new Set(
    windows.flatMap((window) =>
      window.evidence.map((evidence) => evidence.ref),
    ),
  );
  if (value.evidence.some((evidence) => !refs.has(evidence.ref))) {
    return unknownAssessment("Assessment cited unknown evidence references.");
  }
  if (value.verdict === "unknown") {
    return { ...value, suggestedAction: "none" };
  }
  if (
    before.ticket !== after.ticket ||
    before.assignment !== after.assignment ||
    before.observedAt >= after.observedAt ||
    before.watermark >= after.watermark ||
    windows.some(
      (window) => window.coverage?.truncated || window.coverage?.goalTruncated,
    ) ||
    !before.goal ||
    before.goal !== after.goal ||
    value.evidence.some((evidence) => !refs.has(evidence.ref)) ||
    windows.some(
      (window) =>
        !value.evidence.some((citation) =>
          window.evidence.some(
            (evidence) =>
              evidence.ref === citation.ref &&
              ["artifact", "test", "dependency"].includes(evidence.kind),
          ),
        ),
    )
  ) {
    return unknownAssessment(
      "Insufficient comparable evidence windows or invalid citations.",
    );
  }
  if (
    windows.some((window) => window.waitingOn !== "unknown") &&
    ["stalled", "drifting"].includes(value.verdict)
  ) {
    return unknownAssessment(
      "Legitimate wait must be reconciled before alleging lack of progress.",
    );
  }
  // Activity metadata and worker claims alone cannot prove substantive progress or its absence.
  if (
    windows.some(
      (window) =>
        !window.evidence.some((evidence) =>
          ["artifact", "test", "dependency"].includes(evidence.kind),
        ),
    )
  ) {
    return unknownAssessment(
      "Activity and self-reported claims alone are insufficient progress evidence.",
    );
  }
  return value;
}
export interface SemanticModel {
  assess(
    windows: [EvidenceWindow, EvidenceWindow],
    signal: AbortSignal,
  ): Promise<unknown>;
}
/** Separate durable budget/session. One model call globally; expired generations cannot commit. */
export class SemanticAssessor {
  private readonly store: WatchdogStore;
  private readonly model: SemanticModel | undefined;
  private readonly options: {
    callsPerHour: number;
    allowNudge?: boolean;
    leaseMs?: number;
    now?: () => number;
  };
  constructor(
    store: WatchdogStore,
    model: SemanticModel | undefined,
    options: {
      callsPerHour: number;
      allowNudge?: boolean;
      leaseMs?: number;
      now?: () => number;
    },
  ) {
    this.store = store;
    this.model = model;
    this.options = options;
  }
  async observe(raw: unknown): Promise<Assessment | undefined> {
    const window = windowSchema.parse(raw);
    const now = this.options.now ?? Date.now;
    const session = this.store.beginAssessment(
      window,
      now(),
      this.options.leaseMs ?? 30_000,
      this.options.callsPerHour,
    );
    if (!session) {
      return undefined;
    }
    let assessment = unknownAssessment(
      "Two substantive evidence windows and a configured model are required.",
    );
    const pair = session.windows;
    if (pair.length === 2 && this.model && session.budgetReserved) {
      try {
        const windows: [EvidenceWindow, EvidenceWindow] = [pair[0], pair[1]];
        assessment = validateAssessment(
          await this.model.assess(
            windows,
            AbortSignal.timeout(this.options.leaseMs ?? 30_000),
          ),
          windows,
        );
      } catch {
        assessment = unknownAssessment(
          "Assessment provider unavailable or invalid response; observe only.",
        );
      }
    }
    return this.store.finishAssessment(
      session.key,
      session.generation,
      now(),
      assessment,
      this.options.allowNudge ?? false,
    )
      ? assessment
      : undefined;
  }
}
