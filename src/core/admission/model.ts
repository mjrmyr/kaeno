import type { Stored } from "../durable/index.ts";
import { defineDoc } from "@earendil-works/pi-durable";
import { z } from "zod";

export const resourceSchema = z
  .object({ namespace: z.string().min(1), id: z.string().min(1) })
  .strict();
export type ResourceRef = z.infer<typeof resourceSchema>;
export const eventFactsSchema = z
  .object({
    kind: z.string().min(1),
    resources: z.array(resourceSchema).min(1),
    occurredAt: z.number().finite(),
    identity: z.string().min(1),
  })
  .strict();
export type EventFacts = z.infer<typeof eventFactsSchema>;
export const ruleInputSchema = z
  .object({
    scope: z
      .object({
        sources: z.array(z.string().min(1).max(100)).min(1).max(20),
        kinds: z.array(z.string().min(1).max(100)).min(1).max(50),
        resources: z.array(resourceSchema).min(1).max(100),
        allowNone: z.boolean().default(false),
      })
      .strict(),
    instructions: z.string().min(1).max(64000),
    agent: z.literal("kaeno:worker"),
    effects: z
      .object({
        publishProposal: z.boolean(),
        notify: z.enum(["silent-unless-useful", "result"]),
      })
      .strict(),
    budget: z
      .object({
        maxConcurrent: z.number().int().min(1).max(100),
        maxRunsPerHour: z.number().int().min(1).max(1000),
        maxRuntimeMs: z.number().int().min(1).max(86400000),
        maxEventAgeMs: z.number().int().min(1).max(86400000),
      })
      .strict(),
  })
  .strict();
export type RuleInput = z.infer<typeof ruleInputSchema>;

export const policyIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{1,200}$/)
  .refine(
    (id) => !["__proto__", "constructor", "prototype"].includes(id),
    "Reserved policy ID",
  );
export const policyChangeSchema = z
  .object({
    id: policyIdSchema,
    rule: policyIdSchema,
    expectedRevision: z.number().int().nonnegative(),
    input: ruleInputSchema,
  })
  .strict();
export const policyModeSchema = z
  .object({
    rule: policyIdSchema,
    expectedRevision: z.number().int().positive(),
    mode: z.enum(["off", "observe", "auto"]),
  })
  .strict();
class AdmissionConflict extends Error {
  readonly code = "admission_version_conflict";
}

export function admissionConflict(
  message: string,
): Error & { readonly code: string } {
  return new AdmissionConflict(message);
}

export type RuleMode = "off" | "observe" | "auto";
export interface RuleRevision extends RuleInput {
  id: string;
  revision: number;
}
export interface Policy {
  rule: RuleRevision;
  mode: RuleMode;
  version: number;
}
export interface PolicyProposal {
  id: string;
  rule: string;
  expectedRevision: number;
  input: RuleInput;
  status: "pending" | "approved" | "rejected";
  revision?: number;
}
export interface EffectiveAuthorization {
  kind: "standing-rule";
  mandate: string;
  rule: string;
  revision: number;
  resources: ResourceRef[];
  agent: string;
  effects: RuleInput["effects"];
  deadline: number;
  tools: string[];
  active: boolean;
}
export interface Mandate extends Omit<
  EffectiveAuthorization,
  "active" | "tools"
> {
  /** Missing on early checkpoint records; such grants cannot resume execution. */
  tools?: string[];
  destination?: {
    thread: string;
    route: import("../outbox/index.ts").ChannelRoute;
  };
  ticket: string;
  trigger: string;
  createdAt: number;
  revokedAt?: number;
}
export interface AdmissionDecision {
  trigger: string;
  rule: string;
  revision: number;
  kind:
    | "ignore"
    | "would_accept"
    | "accept"
    | "stale"
    | "ineligible"
    | "budget_exhausted"
    | "unavailable";
  reason: string;
  at: number;
  ticket?: string;
}
export interface AdmissionState {
  policies: Record<string, Policy>;
  revisions: RuleRevision[];
  proposals: Record<string, PolicyProposal>;
  decisions: Record<string, AdmissionDecision>;
  mandates: Record<string, Mandate>;
  workKeys: Record<string, string>;
}
export const AdmissionDoc = defineDoc<Stored<AdmissionState>>({
  kind: "kaeno.admission",
  version: 1,
  scope: "session",
  initial: () => ({
    policies: {},
    revisions: [],
    proposals: {},
    decisions: {},
    mandates: {},
    workKeys: {},
  }),
});

/** Resource evidence is adapter-owned. Every referenced resource must be explicitly approved. */
export function matches(
  rule: RuleInput,
  source: string,
  authority: string,
  facts: EventFacts | undefined,
  now: number,
): boolean {
  if (
    !facts ||
    !eventFactsSchema.safeParse(facts).success ||
    authority === "owner" ||
    (authority === "none" && !rule.scope.allowNone)
  ) {
    return false;
  }
  return (
    rule.scope.sources.includes(source) &&
    rule.scope.kinds.includes(facts.kind) &&
    facts.occurredAt <= now &&
    now - facts.occurredAt <= rule.budget.maxEventAgeMs &&
    facts.resources.every((resource) =>
      rule.scope.resources.some(
        (allowed) =>
          allowed.namespace === resource.namespace &&
          allowed.id === resource.id,
      ),
    )
  );
}
