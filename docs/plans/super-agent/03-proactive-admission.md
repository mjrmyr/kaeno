# Assessment 3 — rule-authorized proactive admission

Status: implemented runtime slice in PR #91; see [current admission contracts](../../proactive-admission.md) for host prerequisites, owner API, narrowed supported profile and verification limits. The rest of this document remains the target design, not a deployment claim. Original baseline: `d4043e8`. Read [README.md](README.md) for shared boundaries and post-assessment changes. This plan can be implemented without the other four, but coordinate event metadata with plan 07 and historical decision records with plan 05.

## Problem and outcome

Kaeno can autonomously continue an approved ticket when a trusted event arrives, and routines can start previously approved scheduled work. It cannot authorize a new task from an unsolicited event. Implement **owner-approved standing rules** that let the router evaluate candidates and admit bounded work while keeping `system`/`none` events unprivileged.

Example outcome: an issue report arrives in an approved repository, the agent silently reproduces it, makes a small fix if warranted, publishes only if that rule permits publication, and otherwise stays quiet. The system records why it acted, which rule authorized it, and which effects were permitted.

## Grounding: trace the existing path

Read in full:

- `src/core/router/{model,engine,tools,prompt}.ts`: `receive`, `currentBatch`, `requireOwnerBasis`, `accept`, `handback`, `deliverInput`, `createTicket`, pumping and reports.
- `src/core/authority/index.ts`: all mutating router extension tools require a current owner basis.
- `src/core/work/{plan,commands,task,model}.ts`: frozen root plans, agent/tool selection, child admission and lifecycle.
- `src/core/application/kaeno.ts` and `src/host/composition/{environment,contributions}.ts`: runtime and tool policy composition.
- `src/channels/webhooks/{webhooks,github}.ts`: verified source events and `system`/`none` classification.
- `src/extensions/routines/{routines,store}.ts`: precedent for proposed changes requiring explicit owner approval. Reuse the UX, not a second scheduler.
- `src/extensions/github/{extension,access}.ts`: current host-authorized effects and ticket-owned publications.
- `test/integration/{routing,tool-authority,non-owner-events,routines,work-plans}.test.ts`.

Today `route accept/attach` requires an owner Trigger in the active batch. The candidate-mode prompt's reference to owner preferences does not bypass that check. Preserve this guarantee for ordinary routing. Native embedding code remains trusted, but model tools must never call an unrestricted host `startTicket` as an authorization shortcut.

Upstream precedent: prototype `docs/002-authorization.md`, `src/app/assessment.ts` and `src/policy.ts` implement inferred admission, observe/auto modes, rule assessments and Mandates. Borrow these domain distinctions, not its entire settings/panel implementation.

## Usage first

1. Owner: “When a bug is reported in repo X, silently investigate and propose a small fix; never merge.”
2. Router proposes rule `p17`, showing the exact event scope, specialist, allowed effects, budgets and communication policy. A proposal grants nothing.
3. Owner approves through authenticated API or explicit channel command. The approved immutable revision becomes active in `observe` mode initially.
4. Decisions are recorded as `would_accept`, with matching evidence. Owner switches this exact rule revision to `auto` after inspection.
5. New matching event creates one ticket with a saved Mandate. An unrelated feed event does not.

Proposed API: `GET /v1/policies`, `POST /v1/policies/changes`, `POST /v1/policies/changes/:id/approve|reject`, and a versioned owner update operation for mode/revocation. Final spelling can follow routines. Router tools propose/list policies and assess candidates; they cannot approve themselves.

## Alternatives and synthesis

| Shape                                                                     | What it hides/exposes                                                                 | Decision                                                |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Let preferences or trusted webhooks satisfy owner basis                   | Tiny change but exposes authorization to prompt interpretation and broad source trust | Reject: authentic data is not permission.               |
| One independent agent per source/rule                                     | Hides local inference, exposes duplicate ownership/coordination and reply paths       | Reject: fragments global continuity.                    |
| Durable standing rules plus router assessment and transactional admission | Hides policy revision/race/dedup rules behind one admission command                   | Choose. Keep the existing router as global coordinator. |

**Synthesis:** use the third shape, retain routines' explicit approval UX, and use a single atomic admission check. No universal capability marketplace or parallel task scheduler.

## Domain sketch and ownership

The following types are proposed. Derive JSON schemas and public views from one definition; do not hand-sync policy fields in tools/API/store.

```ts
type ResourceRef = { namespace: string; id: string };
type EventFacts = {
  kind: string;
  resources: ResourceRef[]; // adapter-verified IDs, not extracted from message prose
  occurredAt: number;
};
type RuleMode = "off" | "observe" | "auto";
type Communication = "silent-unless-useful" | "result";
type RuleRevision = {
  id: string;
  revision: number;
  enabled: boolean;
  mode: RuleMode;
  scope: { sources: string[]; kinds: string[]; resources: ResourceRef[] };
  instructions: string;
  agent: string;
  effects: { publishProposal: boolean; notify: Communication };
  budget: {
    maxConcurrent: number;
    maxRunsPerHour: number;
    maxRuntimeMs: number;
  };
};
type CandidateDecision =
  | { kind: "ignore"; reason: string }
  | {
      kind: "accept";
      rule: { id: string; revision: number };
      evidence: string;
      title: string;
      rationale: string;
    };
type Mandate = {
  id: string;
  basis: {
    kind: "standing-rule";
    rule: string;
    revision: number;
    trigger: string;
  };
  resources: ResourceRef[];
  agent: string;
  effects: RuleRevision["effects"];
  deadline: number;
  revokedAt?: number;
};
```

- New `src/core/admission/` owns approved rules, proposals, candidate decisions, reservations and Mandates as pi-durable documents. This is system authorization, not owner memory and not a definition-source file.
- `Engine` remains sole ticket/Trigger writer. Its new narrow `admitCandidate(tx, decision)` reads and validates the approved rule, reserves budget, records the decision, and creates the ticket/Mandate **in the same durable transaction**. The assessor cannot supply an effective permission set.
- Host installs proposal tools and authenticated policy administration; channels consume feature ports rather than importing admission internals.
- Source adapters supply verified structured facts. Core treats resource namespaces opaquely; GitHub IDs belong to the GitHub adapter, not regex parsing in Engine.
- Ticket records reference a Mandate. WORK freezes the effective authorization into root execution and propagates a non-widening reference to every child. Neither `start_work` nor an agent profile can discard it.
- Explicit owner tasks keep their existing admission path. Do not turn a Mandate into authority for memory writes, rule edits, routine proposals or new unrelated tasks.

### Capability enforcement, not just scope prose

Agent/tool selection is narrowed to an owner-approved specialist profile; a rule cannot name arbitrary new tools or extensions. Native credential-bearing effects consult the calling WORK's effective Mandate before performing the operation. For GitHub publication, require `publishProposal`, assigned installation access and matching repository resource. Apply this to children and retries too. Comment delivery also observes the communication policy in plan 07.

Add a small generic core read capability for extensions to obtain effective work authorization; extension code owns interpreting its resource namespace and enforcing its effect. Do not put GitHub operations in core or invent a duplicate global repository-permission database.

**Do not call arbitrary Bash “read-only.”** Sandboxed code can write files and contact allowed networks. The initial policy promises bounded sandbox execution and restricted host credentials/publication, not perfect semantic or network-effect isolation. A rule requiring hard read-only behavior must use a genuinely read-only tool profile and enforced network/filesystem constraints. Fail configuration when requested guarantees exceed the backend/tool profile.

## Event and decision flow

1. Signature/source validation and deterministic noise filtering occur before model inference. Default unknown sources to no proactive admission.
2. Existing subscribed-ticket pass-through remains first for task continuation. Do not create duplicate cold-start tasks for events already owned by a ticket. Handback is eligible for fresh assessment only once, with reasons retained.
3. For unowned events, compute matching rule scopes in code. No eligible rule means record/drop without an LLM turn. A `none` event may be an observation **only if an approved rule explicitly permits observations from that source/scope**; it remains `none` and never enters a worker directly. Authentic event facts and body text have different trust levels.
4. Batch candidate cards at the router with current rule revisions, bounded event context and recall IDs. Assess whether any approved rule applies; select one rule per task in v1. The model cannot combine two rules to union their permissions.
5. `ignore` records a reason. Positive assessments in observe mode record `would_accept` and start no work. Auto mode calls atomic `admitCandidate`.
6. Admission rereads the rule's current revision/mode, source scope, trigger disposition, overlap key and budgets. Stale revision returns a typed stale decision and reevaluates; it does not use cached permission.
7. A silent rule creates no acknowledgement. The worker receives original event text plus a clearly separate Mandate. It uses `dropped`/`quiet` when nothing useful exists; useful final results still route through Engine/outbox.
8. Result notifications and publication remain restricted by the Mandate. When notify is allowed but the source has no outbound channel, require an explicitly configured owner destination; never guess where to post.

A source-scoped delivery ID deduplicates transport retries. A separate policy work key, e.g. `(rule revision, resource, event/action identity)`, deduplicates semantically identical deliveries. Related events already owned by a ticket attach through a validated continuation path, not through a fake owner Trigger. Bound queued plus running admissions, not merely currently executing workers.

## Revocation, edits and failure semantics

- Rule proposal approval uses expected revision; duplicate approval converges to the same rule. Editing scope/effects requires a new approved revision.
- `off`, revoke or narrowed permissions block new admissions immediately in the authoritative transaction. Active Mandates become revoked; send an idempotent control input and cancel running work when the change withdraws execution authority. A purely descriptive edit need not terminate unrelated work.
- Recheck authorization on Assignment wake, child start and native external effects. A queued old ticket cannot resume on revoked authority.
- A host-side operation already in flight may complete after revocation; do not claim transactional revocation across GitHub. Persist intent, reconcile outcome and report the race.
- Save candidate disposition/decision and ticket creation together. Crash after commit reuses the ticket; before commit starts none. Persisted decision IDs prevent a retry consuming a second budget reservation.
- Provider outages retry with bounded backoff; budget exhaustion defers or records `budget_exhausted` without repeatedly invoking the LLM. No backlog “catch-up storm”: coalesce stale events and recheck freshness before admission.
- Rule model inference has a deadline/retry count. An unresolved candidate becomes a visible unavailable decision, not silent disappearance or indefinite requeue.

## Implementation sequence

1. Add pure matching/decision types and durable rule revision/proposal tests. Remove the prompt claim that preferences alone authorize candidate execution.
2. Add trusted event facts without changing existing owner/system behavior. Backward records without facts are ineligible for new proactive acceptance, not guessed from text.
3. Add owner administration/proposals and read-only decision inspection. Keep all new rules off/observe.
4. Integrate batched router assessment and transactional observe decisions. Establish duplicate/handback/freshness semantics before running work.
5. Implement Mandate propagation, native effect guards and deadline/cancellation. Fail closed for extensions used by proactive profiles that do not honor required constraints.
6. Enable opt-in auto mode, silent delivery and bounded budgets. Update routing docs and examples.

## Verification and acceptance

Required tests: spoofed webhook/prose cannot acquire resources; owner report cannot approve a rule; observe never starts work; no matching scope avoids inference; identical/parallel events create one ticket; handback does not loop; edits between assessment and commit are rejected; concurrent admissions honor queued/running budgets; children cannot publish outside scope; expired/revoked Mandates cannot wake; duplicate approval/start/report is idempotent; restart at every commit/effect boundary preserves intent; source without outbound channel uses only its approved owner destination.

Use real pi-durable transactions/SQLite reopen and mocked platform APIs. Run `npm run verify`. Staging exercise: feed unrelated chatter, a reproducible issue and an unreproducible report to a disposable repository in observe mode; inspect decisions, then explicitly enable auto and verify exactly one useful proposal with no chatter. Measure false accepts/ignores, router latency, candidates per source and useful-result rate—not only task completion count.

Done means an unsolicited event can create a demonstrably rule-authorized ticket, with enforcement at publication, revocation and child boundaries. Adding a prompt or a `candidate` enum alone is not completion.

## Tradeoffs and unresolved deployment choices

We accept owner approval and observe-mode friction for auditable standing authority. We accept one-rule-per-task in exchange for avoiding permission union semantics. Default budgets must be explicit in the approval card; owner-specific values are configuration, not inferred from conversation. Whether public outsider observations are enabled is an explicit owner choice, default off. No automatic merge, arbitrary permission grants or autonomous policy self-editing is included.
