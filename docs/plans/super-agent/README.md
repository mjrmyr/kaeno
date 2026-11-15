# Super-agent implementation handoffs

These documents describe the **target design**, not a claim that every capability is implemented. See the implementation status below. They address assessment points **3, 5, 6, 7 and 9**, not the assessment's later prioritization list. Each topic is a standalone handoff with its own grounding, proposed contracts, implementation sequence, failure semantics and verification requirements.

## Implementation status

Implementation is tracked in [PR #91](https://github.com/mjrmyr/kaeno/pull/91), based on this planning branch. These target-design documents are not a blanket completeness or deployment claim. The runtime contracts below supersede the older baseline details where stated; combined integration and independent full-PR review are still in progress.

- **03 — proactive admission:** versioned owner-approved standing rules, observe/auto/off controls, authenticated policy API, atomic cold-start/budget/dedup/mandate writes, frozen root/child tool profiles, live revocation/deadline checks, scoped continuations and bounded router-owned notifications are integrated. CLI auto capability is available only with native GitHub conversation configuration and an execution environment; no owner rule is auto-enabled on installation. No arbitrary MCP/credentialed tools or guessed owner destination are inherited. See [proactive admission](../../proactive-admission.md).
- **05 — memory and recall:** scalable targeted SQL/FTS owner memory, explicit bounded universal preferences, owner-request relevance, exact versioned windows, optimistic corrections and forget/replay safety are integrated. Immutable history, resumable retained-source backfill, SQL projection/rebuild and stable exact graph pages are integrated. Already-trimmed legacy data cannot be reconstructed; search is lexical, not guaranteed semantic recall. See [continuity](../../continuity.md) and [historical recall](../../../src/extensions/history/README.md).
- **06 — worker full-duplex:** managed execution transport, worker-only command tools, durable host intent/completion handling, WORK liveness/cancellation fences and CLI composition are integrated. Real local processes and durable reopen tests cover steering, process-group cancellation, deadline enforcement, one execution witness across host restart, and uncertain daemon loss without replay. Output is a bounded in-memory ring, not a durable full-log archive. See [managed commands](../../managed-commands.md).
- **07 — GitHub conversation:** native issue/PR/review-root transport, verified numeric identity/installation/repository gates, full source retention, causal owner replies, stable reconciled delivery and live mandate resource/publication guards are integrated. Native conversation mode disables direct worker comments. Comment edit/deletion ingestion and live GitHub compatibility remain outside the exercised v1 path. See [GitHub](../../github.md).
- **09 — independent Watchdog:** a separate process/store, dedicated credential, bounded snapshot listener, durable outage incidents/retry/circuit, independent semantic model budget/validation and fenced idempotent nudge/job-stop controls are integrated. Current operational evidence and remaining unsupported controls are documented explicitly in [Watchdog](../../watchdog.md); activity alone is not progress. Separate provider quota, production infrastructure corroboration/restart and staging false-positive measurement are not established by local tests.

No deployment, production authorization changes or live-model/staging compatibility claim accompanies this implementation. Run the applicable staging exercises before rollout. Unsupported effect/control capabilities fail closed, rather than being treated as implemented permission.

## Baseline and required re-grounding

Written against Kaeno commit `d4043e8` (`fix: close tickets with linked PRs and shorten cleanup retention (#85)`). The original assessment used `1b41f9d`; do not implement from its now-outdated GitHub/Kubernetes statements.

Since that assessment, Kaeno already:

- Automatically subscribes the owning ticket when a root or child publishes a PR.
- Shares publication identity across workers of a ticket, while keeping filesystem/accepted-head state conversation-local.
- Provides worker `github_comment`, with a saved retry intent and marker-based response-loss reconciliation.
- Publishes ready-for-review PRs, not only draft PRs.
- Retains Kubernetes ticket workspaces in conversation-scoped PVCs between Assignments.
- Ends tickets following closed/merged Threads. Idle ticket retention is seven days; environment reconciliation runs every 2½ minutes.

An implementing agent must read the current versions of the source files named in its plan and check intervening commits. Proposed names and signatures are design contracts, not claims that these APIs already exist. Small naming changes are fine; changing ownership, authority or recovery guarantees requires updating the design and its tests.

## Plans

| Assessment point              | Handoff                                                | Intended outcome                                                                                                                         |
| ----------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 3: proactive admission        | [03-proactive-admission.md](03-proactive-admission.md) | Owner-approved standing rules allow unsolicited events to initiate bounded work without pretending those events are owner messages.      |
| 5: memory and recall          | [05-memory-and-recall.md](05-memory-and-recall.md)     | No product-level entry-count/age quotas; searchable owner memory and historical work, bounded retrieval rather than bounded retention.   |
| 6: worker full-duplex         | [06-worker-full-duplex.md](06-worker-full-duplex.md)   | Managed background commands return immediately, accept steering during execution, and deliver recoverable completion events.             |
| 7: GitHub-native conversation | [07-github-conversation.md](07-github-conversation.md) | Verified identity, complete incoming context, router-owned outbound conversation, and replies in the correct PR/issue/review discussion. |
| 9: Watchdog                   | [09-watchdog.md](09-watchdog.md)                       | A separately running control loop detects infrastructure and semantic stalls and applies narrowly authorized, fenced interventions.      |

## Shared decisions

1. **Owner authority is not environmental trust.** A signed webhook is authentic input, not permission. Standing rules, owner messages and watchdog grants are distinct, auditable authorizations. A report or job completion never becomes an owner Trigger.
2. **One writer per domain.** Engine writes tickets/Threads/Triggers; WORK writes execution lifecycle; memory owns owner facts; execution daemon owns process reality; channel delivery owns sends. Search indexes and watchdog views are projections, never competing state authorities.
3. **Storage and prompt budgets are different.** Retain historical records without arbitrary product quotas. Paginate queries, cap per-request/model input, and enforce execution/resource safety limits. Do not expose every saved memory in every prompt.
4. **External effects are not SQLite transactions.** Stable intent, reconciliation and explicit uncertain outcomes replace claims of exactly-once shell/network execution.
5. **Channels do not import extensions.** `scripts/check-architecture.ts` enforces this. Host composition injects channel-owned capabilities implemented by extensions.
6. **Independent supervision must actually be independent.** A routine on the main host cannot recover that host when it is wedged. The Watchdog has a separate process, store, model budget and infrastructure identity.
7. **No permission expansion hidden in a retry, worker child, restored workspace or model-generated identifier.** Authorization narrows down the task tree and is checked again at effect boundaries.

Principles shaping these choices: **foundational thinking** makes durable identities and ownership explicit; **boundary discipline** keeps platform authentication and validation at adapters; **make operations idempotent** defines every crash/retry outcome; **exhaust the design space** compares whole-shape alternatives in each plan.

## Coordinating implementation agents

All five plans can be researched independently, but several edit the same core modules. Do not land five uncoordinated branches changing `Engine`, WORK supervision and application composition at once.

Suggested merge order (not a requirement to implement one entire plan before researching another):

1. Agree the small shared domain contracts: event provenance/resource references, ticket authorization reference, monotonic ticket execution revision, and idempotent administrative commands.
2. Memory storage/search and background-job protocol can develop independently. Historical Engine journaling and WORK background-liveness edits should each have one designated owner.
3. Land GitHub event identity/destination support; it can work without proactive admission.
4. Land proactive rules in observe mode, then effect guards and opt-in auto mode.
5. Land watchdog observation against stable read APIs; enable interventions only after crash/race tests and a real staging exercise.

### Explicit integration boundaries

- Plan 03 owns standing-rule authorization and its ticket Mandate. Plan 07 maps verified GitHub owner identity to existing owner authority; it must not create another rule engine.
- Plan 05 owns historical journal/search. Plan 09 can consume its evidence but must function when search is delayed or unavailable.
- Plan 06 owns job state/completion. Plan 09 consumes job identity/heartbeat/deadline and uses the same cancellation operation, never kills a PID directly.
- Plan 07 owns external conversation semantics. Plans 03 and 09 express communication constraints/results through the router/outbox; they do not post GitHub comments themselves.
- Plan 09's `executionRevision` is a fencing value for administrative actions, not the search cursor, Assignment count, wall clock or model inference number.

## Definition of done for each implementation

- Read its grounding files and resolve every named integration point in current code.
- Implement domain behavior, not only tool schemas or prompts.
- Add deterministic tests using the real durable runtime and SQLite reopen where relevant.
- Test interruption before/after each external side effect; test concurrent owner actions.
- Run `npm run verify` on the resulting branch.
- Run the plan's live/staging smoke test before claiming deployed compatibility.
- Update existing documentation, including obsolete statements; do not leave two documented ways to perform the same operation.
- Do not deploy, change production permissions, delete production state or modify cluster manifests in a running cluster as part of a coding handoff. Describe separately authorized deployment steps.

## Upstream reference

The supplied article is the architectural target. The public [DeepSeek prototype](https://github.com/deepseek-ai/dsh-superagent-prototype) was inspected at `8c32a9dc5d72c033816c6a8110b37f40cf94fba4`. It explicitly does not implement everything in the article. Particularly relevant references are its `docs/002-authorization.md`, `src/app/assessment.ts`, `src/policy.ts`, `src/executor/background.ts`, `src/sources/github-channel.ts` and `src/sources/admission-context.ts`. The watchdog plan is a derived design, not an upstream implementation claim.
