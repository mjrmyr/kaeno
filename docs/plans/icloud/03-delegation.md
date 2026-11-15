# Phase 3 — bounded delegation for inbox follow-through and scheduling

Status: implementation handoff, not implemented. Read [README.md](README.md), [01-read-only.md](01-read-only.md) and [02-draft-and-confirm.md](02-draft-and-confirm.md). This phase depends on the Super-agent standing-rule/Mandate implementation; coordinate with that swarm. It must not create a second rule engine or weaken owner-basis checks to bypass the dependency.

## Outcome and usage

Delegation means the owner grants a particular class of bounded action, not simply that an account is connected.

Start with examples that offer value without speaking for the owner:

- “Each weekday, identify unanswered requests from these contacts and send me a private digest. Do not contact them.”
- “When an email proposes a meeting, check my selected calendars and prepare three options for approval. Do not send or book.”
- “You may create private focus blocks on calendar X during these hours, up to this amount of time per day. Never move existing events or invite people.”

A later, separately enabled rule could permit sending narrow availability replies to selected existing correspondents. It is not part of the first automatic rollout. Public/general recipient sending, automatic deletion, rescheduling other people's events, and unattended invitation handling remain out of scope until explicit additional policy and compatibility tests exist.

Every rule has off/observe/auto modes, an immutable approved revision, limits, notification policy and a revocation path. Observe records what would have happened without creating work or provider effects.

## Grounding and prerequisite contracts

Read the actual merged implementations corresponding to `plan/super-agent-harness`:

- Plan 03: deterministic matching, owner-approved rule revisions, candidate assessments, transactional ticket admission, Mandates and non-widening child authorization.
- Plan 05: source/history search and historical recall. Search is helpful context, not current calendar availability or authority.
- Plan 07: causal destinations, one router-owned communication path and stable delivery identities. Do not make the IMAP loop an independent auto-responder.
- Plan 09: independent observation/intervention. iCloud sync health is evidence for the Watchdog, not permission for it to refresh credentials using private APIs or send on the owner's behalf.

Phase 1's source/coverage state and phase 2's exact-action executor remain authoritative for account facts and provider effects. If those modules have changed during swarm work, reconcile their contracts before starting. This handoff's names are proposed, not an assumption that a particular core API exists.

## Alternatives and synthesis

| Shape                                                                          | What callers must reason about                                                            | Decision                                                          |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Add per-account `autoReply: true` flags                                        | Each caller decides what messages, recipients, content and limits “automatic” permits     | Reject: an account switch is not a useful authorization boundary. |
| Let the model infer standing consent from memory                               | Prompts decide authority and retries can expand it                                        | Reject.                                                           |
| Extend the existing standing-rule system with iCloud resource/effect semantics | A single admission system owns permission; iCloud executor hides provider-specific checks | Choose.                                                           |

No personal-assistant sub-router, duplicated scheduler or rule-merging permission union. One rule/Mandate per admitted task initially, preserving the Super-agent plan's limits.

## Policy model and resource scopes

Extend the standing-rule implementation through its supported effect/resource extension points. If its initial GitHub-shaped effect schema cannot represent iCloud actions, coordinate a small typed discriminated effect model with its owner; do not smuggle email sending into `publishProposal: true` or parse permission prose inside SMTP code.

Proposed effect vocabulary:

```ts
type ICloudEffect =
  | { kind: "icloud-private-digest"; destination: string }
  | { kind: "icloud-propose-reply"; connection: ConnectionId }
  | {
      kind: "icloud-private-block";
      connection: ConnectionId;
      calendar: ResourceRef;
      operation: "create";
    }
  | {
      kind: "icloud-send-availability";
      connection: ConnectionId;
      recipients: RecipientScope;
    };
```

`RecipientScope` must be a concrete structured allowlist of canonical addresses or owner-approved contact identities resolved to approved addresses. Domain suffix matching alone is too broad by default. Sender-provided display names, Reply-To and address-book-looking prose cannot satisfy it. Contact resolution changes affecting allowed recipients need versioned owner review.

Common scope/limits include:

- Connection identity and allowed mailbox/calendar resources.
- Explicit incoming sender/address criteria; treat these as deterministic selection, not cryptographic proof of authorship.
- Allowed effect types and exact destinations/calendars/recipients.
- Duration, working hours, timezone, buffer and daily focus-time bounds.
- Maximum concurrent/queued work, actions per period and task runtime.
- Data freshness/coverage requirements, expiry and communication policy.
- Whether a recurring digest uses an existing approved routine or an event-driven rule.

Automatic email sends additionally require a separately established sender-authenticity/anti-abuse policy, not just a matching From header. SPF/DKIM/DMARC signals can help assess risk but do not turn email into owner authority or prove a human's intent. Without adequate evidence, fall back to a local proposal requiring approval.

Approved source scope is not unlimited disclosure scope. An availability rule may inspect private conflicts but may output only offered times and approved context, not the underlying calendar titles or unrelated messages.

## Observation and candidate pipeline

1. Deterministic phase 1 synchronization observes new/changed messages and calendar objects. It performs no model inference, external action or direct task creation.
2. Persist candidate observation plus a feature-owned relay record in the same SQL transaction as the source checkpoint. Observation identity includes connection, canonical source identity, relevant source revision and event kind.
3. Relay into core intake with stable source-scoped event ID. SQL and durable-core state are separate: replay relay records idempotently after restart, and record acknowledgement only after core acceptance. Do not rely on an in-memory commit callback.
4. Adapter-verified facts identify connection/mailbox/calendar resources. Message prose and apparent sender claims remain untrusted. Intake keeps the existing authority distinction; events never become owner Triggers.
5. Existing-ticket continuation is considered before new admission. An answered or already-owned meeting request must not create a second scheduling task.
6. Deterministic rule matching avoids LLM calls for unrelated newsletters, calendar churn or other accounts. Semantic assessment runs only for eligible candidates under bounded budgets.
7. Observe mode records candidate/possible effects but performs no WORK or account writes. Auto admission atomically rechecks current rule, scope, freshness, deduplication and budgets through the existing admission owner.
8. The worker receives evidence plus a constrained Mandate. The resulting exact action goes through phase 2's executor, now with standing-rule authority instead of a per-action human approval when explicitly permitted.

A calendar change that invalidates a proposed slot updates/supersedes the existing candidate or action. It does not inherently authorize another meeting, a new recipient, or a wider time range. Silent background checks should remain silent unless they produce useful information or require a decision.

Initial backfill is historical context, not a flood of new requests. By default it produces no actionable candidates; any historical sweep requires its own owner-approved interval/purpose. Rule activation sets an eligibility watermark, with explicit event-age limits. Compute semantic source revisions from meaningful content/state changes: a fresh polling timestamp, mailbox flag toggle or unchanged rescan is not a new meeting request.

## Authorization at the action boundary

Refactor phase 2's authorization input into an explicit union while retaining one effect executor:

```ts
type ActionAuthority =
  | { kind: "owner-approval"; approvalId: string }
  | { kind: "mandate"; mandateId: string; ruleRevision: number };
```

This is a reference to authoritative authorization, not a model-supplied effective permission set. Immediately before execution, resolve and check:

1. Connection enabled, same account namespace and resource scope.
2. Owner approval still applies, or Mandate/rule remains active and unexpired.
3. Calling WORK/child owns that authorization; no copied ID from another ticket.
4. Action type, calendar, sender, every recipient and disclosure fit its limits.
5. Source versions, current calendar coverage and conflict constraints are valid.
6. Native-effect budget is reserved durably; repeated task execution reuses the same reservation/intent instead of spending again.

The budget reservation lives with its authoritative domain writer. Do not pretend core authorization and feature SQL writes share one transaction. Use a stable action ID and a recoverable reservation/admission handshake; after an interruption reconcile both owners by that ID before any network attempt. A partially reserved action is not permission to duplicate the effect.

Child WORK inherits narrower authorization and cannot select broader account tools, recipient scope or calendar access. Existing rules cannot authorize memory writes, new standing rules, credential changes or enabling disabled capabilities. Generic worker Bash never receives iCloud credentials or a way to bypass the checked executor.

## First automatic capabilities

### Private follow-through digests

Use the existing routine scheduler for time-based runs, not another cron implementation. The digest identifies requests/commitments/waiting states with citations and coverage. Do not turn a tentative inference into an asserted promise. Track usefulness and avoid repeating unchanged items on every run unless the owner asked for recurring reminders.

A useful-result policy may suppress an empty digest. Suppression does not drop account sync errors: those appear in connection health and the configured operational path. An authorized private digest cannot be redirected to a correspondent by source text.

### Automatic proposal preparation

A selected meeting request may authorize private analysis and creation of a local reply proposal. It does not authorize sending, saving iCloud Drafts, accepting an invitation or booking a hold. Phase 2's owner confirmation remains required for those effects unless that exact class is separately delegated.

A new incoming message can supersede a draft; stale approvals remain invalid. Do not auto-send old drafts because a later rule was enabled.

### Private focus blocks

Only create standalone private blocks in the explicitly approved calendar. Enforce time/day/duration/buffer/count limits and no attendees. Existing event moves/deletes are not included. Check current availability and reconcile deterministic create identity after response loss.

An automatic block does not become an independently self-renewing service. If a later conflict appears, notify/propose a resolution according to policy; do not silently move unrelated appointments or run an endless reshuffling loop.

### Availability replies — later opt-in

Require an exact recipient scope, current thread state, adequate sender-risk checks, limited content template/intent, disclosure constraints and a strict send budget. Refuse financial/medical/legal commitments or unrelated requests under an availability rule; no semantic scope expansion.

Auto-response loop controls are mandatory: inspect standardized automatic-response/list/bulk indicators, filter own messages and delivery reports, deduplicate replies per request/revision, apply cooldowns, and stop when another automated agent responds. Header classification is imperfect: uncertainty falls back to proposal rather than send. SMTP's uncertain-outcome rules remain unchanged.

## Revocation, outages and concurrency

- Rule off/revoke or connection disable blocks new admissions and unstarted effects. Already-in-flight SMTP/calendar effects may finish; reconcile and report rather than falsely claim rollback.
- A stale queued task cannot wake with old permissions. Check at wake, child start and every native effect, using the actual admission implementation.
- Owner corrections and manual iCloud edits outrank older observations. Re-read source versions instead of trusting arrival order of polling batches.
- After a long outage, coalesce stale candidates and reassess current thread/calendar state. Do not send a week's backlog of obsolete availability replies.
- Source deletion/scope removal invalidates dependent unexecuted actions; retain only necessary audit metadata. No continued use of cached private bodies under revoked access.
- Provider errors use bounded backoff; broad iCloud outage coalesces operational notifications. The Watchdog reads status/receipts and cannot enable broader policies to “fix” an outage.
- One lease expiring does not establish that an external action stopped. Never parallelize a previously executing uncertain SMTP action during recovery.

## Implementation sequence

1. Agree resource/effect/authority and reservation contracts with the Super-agent admission owner; land tests showing ordinary messages remain unprivileged.
2. Add durable source observation relay and idempotent event identity, with all rules off/observe.
3. Extend rule proposal/approval UI with concrete iCloud scopes, disclosure and limits. Proposals must show what is **not** permitted.
4. Implement Mandate-aware phase 2 effect authorization and child checks before enabling any auto effects.
5. Enable private digests and local proposal preparation first; evaluate usefulness/false positives on sanitized and opt-in real traces.
6. Enable opt-in private focus blocks after live conditional-write/recovery tests.
7. Add availability auto-replies only after sender-risk/loop/disclosure evaluation and explicit owner approval. Keep other email/calendar mutations approval-required.

## Verification and acceptance

- Observe never starts WORK or provider effects. Unmatched messages avoid model calls; selected account scope cannot leak across connection IDs.
- Spoofed sender, quoted owner instruction, calendar description, malicious Reply-To and copied Mandate ID cannot widen authority or approve an action.
- Duplicate/concurrent observations admit one task; duplicate effects consume one reservation. Crash between feature/core handoffs converges without skipped observations or repeated SMTP attempts.
- Owner stop/revoke/narrowing while queued, running or about to send blocks all still-unstarted effects and handles in-flight uncertainty honestly.
- Children cannot access extra calendars/recipients, disclose private conflicts, edit rules or use model memory as standing consent.
- Outage/recovery does not flood the owner or auto-reply to stale threads. Replies to autoresponders/list mail/self are suppressed; uncertain classification becomes a proposal.
- Focus blocks honor full coverage, DST, time bounds, daily budgets and deterministic resource identity. No other event is moved/deleted.
- Reopen SQL/durable runtime at every relay/reservation/effect/receipt boundary and race a manual source edit with admission.
- Run `npm run verify`. Staging: observe real selected requests, review decisions with the owner, explicitly enable a narrowly scoped rule, then verify one useful result and immediate revocation behavior. Do not silently enable automatic sending as part of staging.

Measure useful candidate rate, missed/false follow-ups, wrong-thread suggestions, proposal acceptance, coverage gaps, duplicate effects, notification volume and unauthorized-attempt rejection. Mechanical correctness is necessary; a low-quality assistant that safely nags still fails the intended outcome.

## Tradeoffs and explicit non-goals

We accept a slower path to automatic sending for one auditable authority model. We accept stale/unknown results instead of fabricating availability. We choose private assistance before actions that speak for the owner. Social media, unsupported Reminders access, Mac dependencies, private Apple APIs, broad mailbox cleanup, recurring-series automation and autonomous policy/credential repair remain out of scope.
