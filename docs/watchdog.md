# Independent watchdog — bounded supervision and checked controls

`node src/host/watchdog.ts` is a separate executable with its own SQLite file,
model configuration and durable call budget. It does not open main state, use
worker slots, load native extensions or use the owner API credential. Main starts
a dedicated listener **after recovery** when configured:

- `KAENO_SUPERVISION_TOKEN`: dedicated secret, at least 32 characters, different
  from `KAENO_TOKEN`; never expose it to models.
- `KAENO_SUPERVISION_PORT`: default 8082. Protect with private networking/TLS.
- `KAENO_SUPERVISION_NUDGE=true`: explicitly enable only fixed diagnostic nudges.
- `KAENO_SUPERVISION_STOP_JOB=true`: explicitly enable only exact managed-job stop
  intent. Both controls are **off by default**.

## Independent service configuration

- `KAENO_WATCHDOG_MAIN_URL`: main supervision origin.
- `KAENO_SUPERVISION_TOKEN`: dedicated supervision credential.
- `KAENO_WATCHDOG_DB`: **separate persistent file**, not a main database.
- `KAENO_WATCHDOG_INTERVAL_MS`: default 30000 (100–300000).
- `KAENO_WATCHDOG_SINK_URL`: optional independent operations webhook. Without it,
  structured notices go to stderr for independent log collection.
- `KAENO_WATCHDOG_NUDGE=true`: opt into sending durable nudge intents, in addition
  to main's independent permission. Default observation and alerts only.
- Optional `KAENO_WATCHDOG_PROVIDER` (`anthropic`, `openai`, `openrouter`),
  `KAENO_WATCHDOG_MODEL`, `KAENO_WATCHDOG_AUTH_FILE` (explicit independent credential
  file, never main's default), `KAENO_WATCHDOG_MODEL_CALLS_PER_HOUR` (0–60, default
  6 when a model is configured). No model credential file is loaded by default.
- Optional `KAENO_WATCHDOG_DIAGNOSTIC_PORT`, `KAENO_WATCHDOG_DIAGNOSTIC_TOKEN`
  (separate secret, 32+ chars, different from both supervision/owner credentials)
  and `KAENO_WATCHDOG_DIAGNOSTIC_BIND` (default loopback `127.0.0.1`). Place a
  TLS/authenticated private reverse proxy in front of non-local access.

Provision a separate deployment/PVC, provider quota/account and minimal environment.
Configuration of separate credentials cannot itself enforce separate provider-side
accounts or node placement. No code here deploys or mutates a live cluster.

## Read contract and limits of semantic evidence

`GET /v1/snapshot?cursor=0&limit=100` returns bounded metadata, current Assignment,
monotonic execution revision, exact active run task and journal watermark coherently in one transaction.
Times are real state timestamps, **not evidence of useful progress**. Coverage
begins at journal cutover. Pages are coherent individually, not across concurrent
mutations. Watchdog advances one bounded page per poll, persisting its next cursor
in its own database and returning to zero after the last page. Reopen resumes
that cursor; there is no permanent first-100-ticket ceiling. Concurrent changes
can shift offset pages, so coverage is a repeated traversal, not an MVCC snapshot.
Large installations must size the polling cadence for a complete traversal.

The snapshot remains metadata-only. `GET /v1/evidence?ticket=k1` separately
returns a coherent bounded view of the current Assignment, exact run/revision,
journal watermark and redacted actual owner request or frozen approved-rule goal.
A title is not substituted for missing owner authority; a missing source goal is
unknown. Up to 40 evidence cards are returned, scanning at most 500 journal
records for current-Assignment claims/activity. Journal report cards remain
`claim` and lifecycle cards `activity`; neither becomes a verified fact.

CLI composition additionally injects source-owned native projections:

- Up to ten current-Assignment managed command state/dependency cards, with
  numeric process outcomes and hashed stable references. No command body, label,
  diagnostic reason or process output is included. Exit code zero is **not**
  promoted into a verified passing test or completed owner goal.
- Up to ten ticket-owned last-acknowledged GitHub publication revisions, with
  numeric repository/PR and accepted commit. This proves a native publication was
  acknowledged, not correctness, current remote state, workspace contents or
  fresh progress in the current Assignment.
- Outstanding owned child work and live managed jobs are explicit legitimate
  dependencies/waits, not inactivity failures.

Embeddings can provide the same bounded native-evidence port. Its owner must be a
trusted source adapter, never a worker report parser. Unavailable source readers
remain unknown. No owner-memory corpus, raw tool transcript or command/log bodies
are scanned. Common key/token patterns are redacted and strings bounded; this is
defense in depth, **not a guarantee that arbitrary owner prose contains no
sensitive data**. Both supervision access and the separate evidence store are
sensitive. Evidence endpoints are authenticated with the dedicated scoped token.

Live semantic calls can compare these source facts and cited journal claims
across two windows. Missing substantive facts still force unknown; facts do not
make model judgment authoritative. Empty metadata windows spend no model budget.
Cadence is five minutes per target with independent global call/concurrency
limits; reads/parse failures degrade to unknown, not repair. Reports from other
Assignments are excluded. Native artifact state may be older context and is
explicitly described as last acknowledged, not newly produced evidence.

The semantic engine accepts two strict typed evidence windows, retains them and
immutable assessment receipts in independent SQLite, and reserves hourly calls
**before** network access. Crashes/failures consume the reservation. A global
30-second generation lease limits active calls; an expired assessor cannot commit
or admit a nudge after takeover. Each call has at most two 40-item windows, bounded
goal/summary strings, 1024 output tokens and a 30-second timeout. This is a bounded
call/output allowance, not a dollar-cost guarantee. Older hung provider requests
may still consume provider resources after local timeout.

Strict typed model JSON must cite actual references from **both** comparable
windows. Missing substantive artifact/test/dependency evidence, unknown citations,
changed goal/Assignment, unchanged watermark, legitimate waits or invalid output
abstain unknown. Activity and worker claims alone are insufficient. Extra fields
are rejected. Model text is never used as diagnostic input or repair authority.
Recorded substantive-window tests exercise validation and policy, not diagnostic
accuracy against real workloads. A labeled corpus/staging review is still needed.

## Incidents, notifications and durable actions

Two consecutive failed/stale endpoint windows coalesce into one
`main-unreachable` incident. Cause remains unknown: there is no independent
infrastructure corroboration adapter. Generation-fenced incident leases protect
receipt updates. The independent sink receives a stable delivery key; it must
reconcile response-loss duplicates. Delivery is at-least-once, not an exactly-once
external transaction. Retries use bounded exponential backoff and open a circuit
after six failures. Healthy observation resolves the outage; a later episode has
a new notification identity. Deterministic alerts continue without a model.

An explicitly enabled, validated stalled assessment can persist one fixed nudge
intent **per Assignment**, before network effects. The action outbox retains target,
assessment generation, stable operation ID, lease and receipt. Superseded
assessments cannot claim pending actions; expired action leases cannot overwrite
new receipts. Response loss retries the same operation ID across reopen. Failed
requests back off and open a circuit after six failures. Validated stalled/drifting episodes also coalesce independently notified progress
incidents with cited assessments. Later healthy/waiting assessments or an observed
Assignment change resolve them; unknown evidence does not pretend resolution.
There is no model-directed
job cancellation or arbitrary HTTP/shell execution.

`POST /v1/nudge` takes only
`{operationId,incident,ticket,assignment,expectedRevision,expectedRun}`. Main resolves durable
idempotency first, then fences Assignment/revision/exact run identity/WORK and run abort state in the
**same Engine transaction** as enqueueing a fixed diagnostic to an already-live
run and recording its receipt. It never defers a dispatch, wakes stopped work or
starts a replacement. Owner stop withdraws unconsumed diagnostics atomically.

`POST /v1/stop-job` takes those fields plus `jobId`. A consumer-owned callback
injected by host composition invokes `cancelCommand(tx,{workId,jobId})` only after
same-transaction target fencing (including the exact observed active run). The job owner records exact managed-job
cancellation intent, not a PID kill or uncertain-effect replay. Accepted means
intent admitted, **not confirmed cancellation**; normal job evidence remains
authoritative. Missing jobs produce stale receipts, not broader cancellation.

`POST /v1/interrupt-assignment` accepts the same checked identity fields as nudge.
It is disabled unless `KAENO_SUPERVISION_INTERRUPT_ASSIGNMENT=true` and the WORK
backend supplies strict `suspend`. Admission atomically records the receipt,
Ticket pause intent and WORK latch behind the exact Assignment/revision/live-run
fence. Accepted means **pause intent**, not confirmed quiescence. Engine's durable
pump aborts only the saved old WORK ID, including after a crash between admission
and abort; it never substitutes `stopTicket`, ends the ticket or releases its root.

Interruption cancels managed jobs and descendants. Strict bottom-up child backend
cleanup and job stop witnesses precede strict root suspension. Kubernetes waits
for Pod termination while retaining its PVC; sandbox stop retains its root.
A failed strict stop can leave an SDK-terminal task, so independent confirmation
retries from durable task history and retains its reservation. SDK terminality
alone is not a stop witness.

Confirmation runs outside the serialized scheduler, singleflight per saved old WORK
ID (including direct WORK-facade callers). Pending targets are rediscovered from
durable WORK latches, not open tickets: owner stop removes scheduling membership,
not cleanup ownership. An owner-ended root remains protected as live until strict
confirmation succeeds; only then does normal environment reconciliation omit it
from both live WORK and retained ticket workspaces and permit disposal. A paused
open root remains retained even after confirmation. A held backend cannot block unrelated
admissions or pump-driven authorization checks. Attempts have a 10-second context
budget and retry no faster than every two seconds after the previous attempt
actually settles. Deadline expiry cancels SDK operations that honor context; it
reports the overdue attempt but **does not evict its live slot** or release its
reservation. The strict environment `suspend`/`release` contracts do not accept a
context or AbortSignal: a non-returning backend cannot be cancelled or safely
retried concurrently. Such a target remains unavailable for resume, not confirmed.
An expired attempt cannot later acknowledge quiescence; a subsequent settled retry
must reconfirm all witnesses.

Router close cancels attempt contexts and reports outstanding old WORK IDs without
waiting indefinitely for uncancellable backend calls. Tracking survives reopening
the same router object; durable latches survive full Harness/process reopen and
restart reconciliation. Full shutdown cannot join/cancel those external backend
promises: do not run a newly opened Harness against the same store concurrently
with an old runtime still shutting down. Cross-process backend action deduplication
is not provided by this in-memory singleflight. Exact old WORK resource identity
and the durable reservation remain authoritative throughout; restarting does not
prove that a backend stopped.

A root/ancestor latch blocks replacement/nested WORK
launches until confirmed stopped. New inputs are retained while paused; they do
not wake or automatically resume the ticket.

Only the main **owner bearer credential** can `POST /v1/tickets/kN/resume` (202
when quiesced, otherwise 409). The supervision credential cannot use that route.
Resume clears the confirmed latch and queues a new Assignment on the same retained
workspace; it is not transparent replay. Owner stop wins over later stale requests.
The watchdog does not automatically call native interruption; operator enablement
and any higher-level policy remain separate from the backend safety mechanism.

Duplicate operation IDs return the original main receipt even after target changes,
restart or disabling authority. IDs are globally unique and must never be reused
for another action. A nudge is a status/checkpoint request, not a new goal or
permission. Main API receipt retention is independent of watchdog-store retention.

## Independent operator diagnostics

With diagnostic listener enabled, authenticated read-only `GET /v1/incidents`,
`/v1/assessments`, `/v1/actions` expose retained incident/assessment/action receipts
without depending on main. `limit` (1–100) and `offset` paginate; responses are
bounded to 128,000 UTF-8 JSON bytes **including the response envelope** and return
`nextOffset` plus explicit `coverage`. Stored assessment receipts remain immutable.
Ordinary items include their retained windows, citations, uncertainty and recommendation;
an oversized single assessment is an explicitly truncated diagnostic marker with an
advance to the next record and an authenticated `/v1/assessment-detail?receipt=...&start=0`
continuation. That stable receipt key is independent of list offsets. Detail responses
contain `encoding: "json-text-codepoints"`, `chunk`, `nextStart` and `totalCodepoints`;
concatenate chunks in order until `nextStart: null`, then JSON-parse to recover the
**exact stored receipt**, including all original windows and cited explanations.
List pages are bounded views, not a claim that every window is present on one page.

Main evidence uses a shared 64,000-byte whole-JSON budget. Owner/frozen-rule goal
and native cards are preferred over activity/worker claims; byte projection drops
whole cards without rewriting their provenance. `coverage` identifies bounded
journal/native scope, omitted cards, and goal/text truncation. Journal scanning is
limited to 500 recent events and 40 journal cards; native adapters also have their
own bounded source coverage, so even a byte-complete response is not exhaustive.
Truncated evidence windows cannot authorize a non-unknown semantic verdict. Missing
source facts remain unknown. An identity/goal envelope that cannot fit returns typed
`null` (unavailable), not an oversized body silently discarded by the watchdog.
All POSTs are rejected. `/v1/capabilities` describes the source-dependent native evidence coverage and
explicitly identifies unsupported infrastructure repair. Main controls are
independently opt-in; native interruption is never automatically invoked, and diagnostic capability descriptions never grant permission. Unavailable is not permission for arbitrary
model repair. This is a read-only API, not a natural-language maintenance channel.

## Verification and remaining phases

Tests cover strict two-window/citation rejection, legitimate wait abstention,
durable model budget, assessor/action takeover, response-loss nudge reconciliation,
main nudge/job-command races and SQLite reopen, native managed/publication evidence,
bounded snapshot traversal/reopen, and sink retries/circuit behavior. Assessment
lease checks use targeted indexed SQL rather than loading all historical windows;
pending notification selection excludes historical resolved/delivered rows.
A real standalone-process smoke starts this entry point against healthy mock main,
switches main to HTTP 503, receives a separate sink notice, then reopens SQLite.
This proves local process independence, not production failure-domain isolation.

Remaining wider-target/staging work includes exhaustive workspace/test evidence,
interactive maintenance, infrastructure corroboration/restart, approved maintenance
proposals, retention tooling and labeled staging game-day measurements. Source
projections are deliberately limited to their real native acknowledgments.
**Interruption is disabled by default; infrastructure restart remains unavailable**; `stopTicket` is never used as a
preserve-workspace substitute. Main's existing recovery/job/workspace owners remain
authoritative. This is not completed plan 09 and does not claim safe transparent
restart or model diagnostic accuracy. Use independent platform probes for both
processes; authorize deployment/rotation/RBAC changes separately.
