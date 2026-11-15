# Historical recall projection

The host installs three assistant-only, read-only native tools: `search_history`,
`read_history_event`, and `read_history_page`. Workers do not acquire these tools
through the default policy. Search results are historical evidence, not owner
instructions, permission grants, or a claim that an old workspace still exists.

Only the core's typed journal range reader feeds this index. No durable SQLite
internals, conversation entries, tool transcripts, memory tool results, or memory
prompt sections are scanned. Explicit trigger/input/report text may itself quote
an owner fact; history is not a global-erasure guarantee for quoted copies.

`history_projection*` in `kaeno.sqlite` is disposable derived data. Each batch of
at most 100 immutable events writes SQL rows, FTS rows, and its sequence checkpoint
in one transaction. Restart polling catches up even if every commit notification
was missed. A wake processes at most ten batches; later polls continue the work.
Search also attempts one bounded wake. Errors retain prior searchability and are
visible in status, together with the applied and last observed source watermarks.
To rebuild while the process is stopped, remove all three `history_projection*`
tables (including the FTS virtual table via `DROP TABLE`, not its shadow tables),
then restart. This version does not implement an online side-by-side index switch.

Coverage is **journal since cutover only**. There is no legacy backfill, and old
trimmed reports/assignments cannot be recovered by this extension. No claim of
complete pre-cutover history is made. Exact event reads use the authoritative
public journal port, not the SQL copy, so index lag does not prevent exact recall.
Report/artifact URLs present in typed payloads are indexed as text; no arbitrary
workspace crawling or artifact discovery is attempted. The global journal page
reader is not a dedicated thread/assignment graph API; filter search by canonical
`ticket:ID` or `trigger:ID` and fetch event citations for precise payloads.

Search uses at most 16 literal Unicode word tokens from a maximum 512-character
query, combined with AND. FTS operators are never interpreted. Pagination is in
ascending immutable event sequence, **not relevance rank**; cursors bind the query,
filters and an index watermark, preventing concurrent ingestion from shifting an
existing page. Limits are 50 search/reference hits, 320-character hit excerpts,
and 8,000 UTF-16 code units per exact event window. Exact windows reject an offset
inside a surrogate pair and return a safe `nextOffset`. Large payloads are not
silently truncated in storage. Search match explanations, semantic ranking,
conversation recall, and old conversation backfill remain out of scope.

## Verification and local measurement

Unit tests cover transactional rollback, FTS safety, replay, reopen/checkpoint,
fixed-watermark paging, bounded catch-up, source reads before projection,
UTF-16 windows, failed-source status, polling and stop lifecycle, and native
read-only contribution declarations. Parent integration must verify the real
core journal adapter and host start/close policy composition.

An ephemeral local SQLite benchmark (Node v24.22.3, this sandbox, rollback journal,
100,000 synthetic typed reports with ~350-character JSON payloads, batches of 100)
measured 18.35 seconds ingestion, 89,149,440-byte database, and p50 17.67 ms /
p95 25.16 ms over 100 alternating broad `Orion CI` and selective `kaeno PR 42`
20-hit searches. These are local mechanics measurements, not a cluster SLA.
A staging target of p95 below 250 ms requires measurement on actual cluster
storage plus backup/restore/reindex and model-level vague-recall evaluation.
