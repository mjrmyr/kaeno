import type { Tx, TaskId, ConversationId } from "@earendil-works/pi-durable";
/** Metadata only: timestamps indicate activity, never substantive progress. */
export interface WorkSnapshot {
  ticket: string;
  assignment: number | null;
  executionRevision: number;
  activeRun: number | null;
  status: string;
  updatedAt: number;
  lastReportAt: number | null;
  waitingOn: "owner" | "unknown";
}
export interface SupervisionSnapshot {
  version: 1;
  observedAt: number;
  watermark: number;
  coverage: "journal-since-cutover";
  works: WorkSnapshot[];
  nextCursor: number | null;
}
export interface SupervisionReader {
  evidence?(ticket: string): Promise<SupervisionEvidence | null>;
  interrupt?(request: NudgeRequest): Promise<ControlReceipt>;
  stopJob?(request: StopJobRequest): Promise<ControlReceipt>;
  nudge?(request: NudgeRequest): Promise<ControlReceipt>;
  snapshot(cursor: number, limit: number): Promise<SupervisionSnapshot>;
}

/** Exact execution identity; no free-form model text crosses this command. */
export interface NudgeRequest {
  operationId: string;
  incident: string;
  ticket: string;
  assignment: number;
  expectedRevision: number;
  expectedRun: number;
}
export interface ControlReceipt {
  operationId: string;
  status: "accepted" | "stale" | "not-authorized" | "unavailable";
  at: number;
  submission: number | null;
  jobOutcome?: "not-found" | "settled" | "stopping";
}

export interface StopJobRequest extends NudgeRequest {
  jobId: string;
}
/** Composition supplies the exact managed-job cancellation owner; never shell/PID authority. */
export type CancelManagedJob = (
  tx: Tx,
  target: { workId: TaskId; jobId: string },
) => Promise<{ kind: "not-found" | "settled" | "stopping" }>;

/** Journal excerpts are claims/activity, never inferred artifact or test facts. */
export interface SupervisionEvidence {
  ticket: string;
  assignment: number;
  executionRevision: number;
  activeRun: number | null;
  observedAt: number;
  watermark: number;
  goal: string;
  coverage?: {
    scope: "bounded-journal-and-native";
    truncated: boolean;
    omittedCards: number;
    goalTruncated: boolean;
  };
  waitingOn: "owner" | "children" | "job" | "provider" | "capacity" | "unknown";
  evidence: {
    ref: string;
    kind: "claim" | "activity" | "artifact" | "dependency" | "test";
    summary: string;
  }[];
}

/** Only native source owners may supply facts; worker reports remain claims. */
export interface NativeSupervisionEvidence {
  waitingOn?: "job" | "children";
  evidence: {
    ref: string;
    kind: "artifact" | "dependency" | "test";
    summary: string;
  }[];
}
export type ReadNativeSupervisionEvidence = (
  tx: Tx,
  target: { ticket: string; workId: TaskId; conversation: ConversationId },
) => Promise<NativeSupervisionEvidence>;

export {
  SUPERVISION_EVIDENCE_BYTES,
  SUPERVISION_DIAGNOSTIC_BYTES,
  jsonBytes,
  boundSupervisionEvidence,
} from "./transport.ts";
