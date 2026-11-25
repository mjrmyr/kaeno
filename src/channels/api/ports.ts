export interface MemoryQuery {
  kind?: "preference" | "memory";
  cursor?: string;
  limit?: number;
}
export interface MemoryRecord {
  id: string;
  kind: "preference" | "memory";
  title: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
  alwaysActive: boolean;
}
export interface MemoryPage {
  items: (MemoryRecord & { excerpt: string })[];
  nextCursor?: string;
  revision: number;
}
export interface MemoryAccess {
  list(query?: MemoryQuery): MemoryPage;
  search(text: string, query?: MemoryQuery): MemoryPage;
  get(
    id: string,
    offset?: number,
    maxChars?: number,
    version?: number,
  ):
    | (MemoryRecord & {
        text: string;
        offset: number;
        nextOffset?: number;
        totalChars: number;
      })
    | undefined;
  update(
    id: string,
    content: {
      title?: string;
      text: string;
      alwaysActive?: boolean;
      expectedVersion: number;
    },
  ): boolean;
  remove(id: string): boolean;
}

export interface RoutineFields {
  name: string;
  instructions: string;
  schedule:
    { every: number } | { at: string; timeZone: string; days?: number[] };
  thread: string;
  timeoutMinutes: number;
  enabled: boolean;
}

export interface Routine extends RoutineFields {
  id: number;
  updatedAt: number;
}

export interface RoutineView extends Routine {
  lastRun?: {
    ticket: string;
    startedAt: number;
    status: string;
    report?: string;
  };
  nextRun?: number;
}

export type RoutineChange = (
  | { action: "create"; input: RoutineFields }
  | {
      action: "update";
      routineId: number;
      baseUpdatedAt: number;
      input: RoutineFields;
    }
  | { action: "delete"; routineId: number; baseUpdatedAt: number }
) & {
  id: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  decidedAt?: number;
  result?: number;
};

export interface RoutineAccess {
  describe(now: number): Promise<RoutineView[]>;
  create(input: unknown): Routine;
  replace(id: number, input: unknown): boolean;
  remove(id: number): boolean;
  changes(): RoutineChange[];
  approve(id: string): RoutineChange;
  reject(id: string): RoutineChange;
  runNow(id: number): Promise<string>;
}

export interface EgressEndpoint {
  name: string;
  upstream: string;
  headers: readonly string[];
}

export interface WebhookSecretAccess {
  describe(): string[];
  put(source: string, input: unknown): { source: string };
  remove(source: string): boolean;
}

export interface EgressAccess {
  describe(): EgressEndpoint[];
  put(name: string, input: unknown): EgressEndpoint;
  remove(name: string): boolean;
}

export interface BoundaryAccess {
  listBoundaries(): { name: string; hash: string; updatedAt: number }[];
  putBoundary(
    name: string,
    source: unknown,
  ): { name: string; hash: string; updatedAt: number };
  removeBoundary(name: string): boolean;
  listSecretNames(): string[];
  putSecret(name: string, input: unknown): { name: string };
  removeSecret(name: string): boolean;
  readIdentities(): { owner: readonly string[]; trusted: readonly string[] };
  putIdentities(input: unknown): {
    owner: readonly string[];
    trusted: readonly string[];
  };
}

export interface ProposalAccess {
  listProposals(): unknown[];
  reviewProposal(name: string): Promise<unknown>;
  approveProposal(
    name: string,
    input: unknown,
  ): { name: string; hash: string; updatedAt: number };
  rejectProposal(name: string): boolean;
}
