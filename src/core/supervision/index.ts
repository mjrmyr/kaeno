/** Metadata only: timestamps indicate activity, never substantive progress. */
export interface WorkSnapshot {
  ticket: string;
  assignment: number | null;
  executionRevision: number;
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
  snapshot(cursor: number, limit: number): Promise<SupervisionSnapshot>;
}
