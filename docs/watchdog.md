# Independent watchdog — conservative, partially implemented plan 09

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
mutations. Watchdog observes the first bounded page per poll; it does not claim
complete coverage beyond that page.

The snapshot remains metadata-only. `GET /v1/evidence?ticket=k1` separately
returns a coherent bounded view of the current Assignment, exact run/revision,
journal watermark, redacted title (a **goal summary**, not the complete owner
mandate) and up to 40 current-Assignment report claims/lifecycle observations,
scanning at most 500 journal records. Reports carry `claim` provenance and stable
`journal:N` references; lifecycle is `activity`. Neither is promoted into verified
progress. No owner memory, raw tool transcript or output is exposed. Common key/
token/credential patterns are redacted and strings bounded; this is defense in
depth, **not a guarantee that arbitrary prose contains no sensitive data**. Treat
both supervision channel and separate watchdog database as sensitive.

Live semantic calls can now compare cited journal claims across two windows and
produce useful **unknown** explanations of reported blockers and uncertainties.
There is still no vetted artifact/test/dependency fact source: report claims alone
cannot substantiate healthy/stalled/drifting verdicts or authorize nudges. Empty
metadata windows spend no model budget. Model cadence is five minutes per target,
with independent global budget/concurrency limits. Read/parse failures degrade to
unknown observations, not repair. Other Assignments' reports are excluded.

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

Duplicate operation IDs return the original main receipt even after target changes,
restart or disabling authority. IDs are globally unique and must never be reused
for another action. A nudge is a status/checkpoint request, not a new goal or
permission. Main API receipt retention is independent of watchdog-store retention.

## Independent operator diagnostics

With diagnostic listener enabled, authenticated read-only `GET /v1/incidents`,
`/v1/assessments`, `/v1/actions` expose retained incident/assessment/action receipts
without depending on main. `limit` (1–100) and `offset` paginate; responses are
bounded to 128 KB and return `nextOffset`. Assessment receipts include the exact
windows, citations, uncertainty and action recommendation for incident explanation.
All POSTs are rejected. `/v1/capabilities` explicitly returns `unavailable` for
verified progress evidence, preserve-workspace interruption and infrastructure
restart, including exact reasons. Unavailable is not permission for arbitrary
model repair. This is a read-only API, not a natural-language maintenance channel.

## Verification and remaining phases

Tests cover strict two-window/citation rejection, legitimate wait abstention,
durable model budget, assessor/action takeover, response-loss nudge reconciliation,
main nudge/job-command races and SQLite reopen, plus sink retries/circuit behavior.
A real standalone-process smoke starts this entry point against healthy mock main,
switches main to HTTP 503, receives a separate sink notice, then reopens SQLite.
This proves local process independence, not production failure-domain isolation.

Still missing: vetted substantive artifact/test/dependency fact source, natural-language
maintenance surface, native preserve-workspace Assignment interruption with descendant/job
quiescence and holder fencing, infrastructure corroboration/restart, approved
maintenance proposals, retention tooling and staging game-day measurements.
**Interruption and restart remain disabled**; `stopTicket` is never used as a
preserve-workspace substitute. Main's existing recovery/job/workspace owners remain
authoritative. This is not completed plan 09 and does not claim safe transparent
restart or model diagnostic accuracy. Use independent platform probes for both
processes; authorize deployment/rotation/RBAC changes separately.
