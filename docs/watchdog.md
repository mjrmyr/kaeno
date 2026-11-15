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
