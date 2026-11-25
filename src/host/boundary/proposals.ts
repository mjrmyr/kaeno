import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import type { Declaration } from "./protocol.ts";
import type { BoundaryRuntime } from "./runtime.ts";
import {
  parseBoundarySource,
  type BoundaryProposal,
  type BoundaryStore,
  type BoundarySummary,
} from "./store.ts";

const approvalSchema = z.object({ hash: z.string() }).strict();

export interface ListChange {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export interface CapabilityChanges {
  readonly secrets: ListChange;
  readonly upstreams: ListChange;
  readonly functions: ListChange;
  readonly descriptionChanged: boolean;
}

export interface ProposalReview {
  readonly name: string;
  readonly hash: string;
  readonly proposedBy: string;
  readonly proposedAt: number;
  readonly approvedHash: string | null;
  readonly declaration: Declaration;
  readonly changes: CapabilityChanges;
  readonly missingSecrets: readonly string[];
  readonly diff: string;
}

export interface BoundarySources {
  readonly approved: { hash: string; source: string } | null;
  readonly proposed: BoundaryProposal | null;
}

function compareLists(
  before: readonly string[],
  after: readonly string[],
): ListChange {
  return {
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
  };
}

function compareDeclarations(
  before: Declaration | undefined,
  after: Declaration,
): CapabilityChanges {
  return {
    secrets: compareLists(before?.secrets ?? [], after.secrets),
    upstreams: compareLists(before?.upstreams ?? [], after.upstreams),
    functions: compareLists(before?.functions ?? [], after.functions),
    descriptionChanged: before?.description !== after.description,
  };
}

export class BoundaryProposals {
  private readonly store: BoundaryStore;
  private readonly runtime: BoundaryRuntime;

  constructor(store: BoundaryStore, runtime: BoundaryRuntime) {
    this.store = store;
    this.runtime = runtime;
  }

  async proposeBoundary(
    name: string,
    source: unknown,
    proposedBy: string,
  ): Promise<{ name: string; hash: string; declaration: Declaration }> {
    const boundary = parseBoundarySource(name, source);
    const declaration = await this.runtime.inspectSource(name, boundary);
    this.store.putProposal(boundary, proposedBy);
    return { name: boundary.name, hash: boundary.hash, declaration };
  }

  readSources(name: string): BoundarySources {
    return {
      approved: this.store.readBoundary(name) ?? null,
      proposed: this.store.readProposal(name) ?? null,
    };
  }

  listProposals(): Omit<BoundaryProposal, "source">[] {
    return this.store.listProposals();
  }

  async reviewProposal(name: string): Promise<ProposalReview | undefined> {
    const proposal = this.store.readProposal(name);
    if (!proposal) {
      return undefined;
    }
    const approved = this.store.readBoundary(name);
    const declaration = await this.runtime.inspectSource(name, proposal);
    const approvedDeclaration = approved
      ? await this.runtime.inspectSource(name, approved).catch(() => undefined)
      : undefined;
    const secretNames = this.store.listSecretNames();
    return {
      name,
      hash: proposal.hash,
      proposedBy: proposal.proposedBy,
      proposedAt: proposal.proposedAt,
      approvedHash: approved?.hash ?? null,
      declaration,
      changes: compareDeclarations(approvedDeclaration, declaration),
      missingSecrets: declaration.secrets.filter(
        (secret) => !secretNames.includes(secret),
      ),
      diff: createTwoFilesPatch(
        approved ? `${name}@${approved.hash}` : "/dev/null",
        `${name}@${proposal.hash}`,
        approved?.source ?? "",
        proposal.source,
      ),
    };
  }

  approveProposal(name: string, input: unknown): BoundarySummary {
    return this.store.approveProposal(name, approvalSchema.parse(input).hash);
  }

  rejectProposal(name: string): boolean {
    return this.store.removeProposal(name);
  }
}
