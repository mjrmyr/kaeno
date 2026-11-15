# Independent watchdog (observe-only initial slice)

`node src/host/watchdog.ts` is a separate process with a separate SQLite file. It
never opens main state, consumes worker slots, uses `KAENO_TOKEN`, or executes
repairs. Main optionally starts a separate read-only listener **after recovery**:

- `KAENO_SUPERVISION_TOKEN`: dedicated secret, at least 32 characters, different
  from owner token; do not expose it to models.
- `KAENO_SUPERVISION_PORT`: default 8082. Protect with private networking/TLS.

Supervisor configuration:

- `KAENO_WATCHDOG_MAIN_URL`: main supervision origin.
- `KAENO_SUPERVISION_TOKEN`: same dedicated read credential.
- `KAENO_WATCHDOG_DB`: **separate persistent file**, not main databases.
- `KAENO_WATCHDOG_INTERVAL_MS`: default 30000.
- `KAENO_WATCHDOG_SINK_URL`: optional independent operations webhook. Without it,
  structured notices go to stderr for independent log collection.

`GET /v1/snapshot?cursor=0&limit=100` returns bounded metadata, current Assignment
and execution revision plus a journal watermark in one transaction. Times are
real state timestamps, **not evidence of useful progress**. Coverage begins at
journal cutover; missing inference/tool/artifact/dependency data is unknown. The
API deliberately excludes raw goals, transcripts, output, credentials and memory.
Pages are coherent individually; concurrent mutations may change pagination.

Two consecutive failed/stale endpoint windows open one `main-unreachable`
incident. The cause remains unknown (no infrastructure corroboration adapter yet).
SQLite incident/receipt state survives restarts. Generation-fenced leases prevent
old scan receipts from replacing newer ones. A stable delivery key permits a sink
to deduplicate response-loss retries; delivery itself is at-least-once, not an
exactly-once external transaction. Notification retry uses bounded exponential
backoff, opening a circuit after six failures. A healthy observation resolves the
incident; a later episode has a new delivery identity. Operators can inspect the
separate incident database; a read-only diagnostic HTTP interface is still pending.

This is useful independent outage observation, **not completed plan 09**. Semantic
assessment, progress evidence windows, configurable model session/budget, checked
nudge/job-stop, preserve-workspace Assignment interruption and infrastructure
restart remain deferred. There is no arbitrary repair or hidden owner authority.
Use platform probes for both processes. Separate deployment/storage/RBAC,
credential rotation, real provider outages and staging game-day false-positive
measurement require separately authorized rollout; nothing here deploys or mutates
a live cluster.

## Reconstructed control and assessment slice

Main may opt into `KAENO_SUPERVISION_NUDGE=true`. `POST /v1/nudge` accepts only
`{operationId,incident,ticket,assignment,expectedRevision}` (no diagnostic text).
It atomically records a durable receipt and queues a fixed diagnostic into an
**already live** run after checking the Assignment, execution revision and abort
marks. It never dispatches deferred work or starts a run. Owner stop withdraws
unconsumed diagnostics in the same transaction. Duplicate operation IDs return
the original receipt even after restart/target change. Operation IDs are globally
unique in main state and must never be reused for another action. This narrow
capability does not authorize goal expansion. All controls remain disabled by
default; watchdog does not yet automatically invoke this endpoint.

The separate watchdog SQLite store now retains two-window assessment sessions,
immutable assessment receipts, a global model-call lease with generation fencing,
and hourly call reservations made before network effects. Provider failures/crashes
consume their reservation. Optional model configuration is separate:
`KAENO_WATCHDOG_PROVIDER` (`anthropic`, `openai`, `openrouter`),
`KAENO_WATCHDOG_MODEL`, `KAENO_WATCHDOG_AUTH_FILE` (explicit independent credential
file; never main's default), and `KAENO_WATCHDOG_MODEL_CALLS_PER_HOUR` (0–60,
default 6). Each request is bounded to two 40-item evidence windows, 1024 output
tokens and a 30-second lease/timeout. This is an independent bounded call budget,
not a dollar-cost guarantee or a separate provider account enforced by code.
Provision the watchdog with its own provider account/quota and minimal environment.

Strict model JSON must cite actual references from **both** comparable windows.
Missing goal/substantive artifact/test/dependency evidence, unknown citations,
changing goals/Assignment, unchanged watermark, legitimate waits or invalid output
abstain `unknown`; arbitrary extra fields are rejected. No model text enters the
nudge. **Current main snapshots contain activity metadata only**, so live scans
persist `unknown` without spending model budget. Recorded substantive-window tests
exercise the semantic validator, not real diagnostic accuracy. Needed next: a
sanitized bounded evidence/goal source with stable artifact/test/dependency refs;
current timestamps and worker claims are intentionally not promoted to proof.

A standalone process smoke test starts the actual watchdog entry point against a
healthy mock main, switches main to HTTP 503, receives an independent sink notice,
and reopens the watchdog SQLite receipt. This proves local process independence,
not production node/storage/provider isolation. Native checked job cancellation,
preserve-workspace Assignment interruption, deterministic restart, semantic action
policy and a diagnostic HTTP interface remain pending. No live deployment occurs.
