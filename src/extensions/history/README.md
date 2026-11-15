# Historical recall projection

The host installs four assistant-only, read-only native tools: `search_history`,
`read_history_event`, `read_history_page`, and `read_history_graph`. Workers do not acquire these tools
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
The service's `rebuild()` resets SQL rows, FTS and checkpoint transactionally,
then catches up in bounded batches. A crash during replay resumes from its last
committed batch. Source IDs and durable graph links do not change. This is an
in-place rebuild: prior search results are unavailable while replaying, and lag
is explicit; it is not an online side-by-side index switch.

## Cutover and retained backfill

The first bounded maintenance transaction pins `RouterDoc.nextTrigger`,
`nextTicket`, and the journal watermark together. It then seeds canonical receipts
and graph links from the existing journal before iterating contiguous `t1..tN`
and `k1..kN` public document IDs, never the recent rings or private durable SQL.
The durable phase/cursor resumes across interruption/reopen. Each host wake
processes five source units before projection; core callers may choose 1–100.
A ticket unit copies only its bounded retained report/Assignment caches, not its
unbounded pending queue. Receipts suppress retained-source duplicates already in
the journal, including new appends committed after cutover. Trigger identity is
its ID, Assignment identity is ticket/work ID, and retained report identity is
ticket plus exact report value (legacy caches have no journal report key).
Retained report keys are `retained:TIMESTAMP`; exact event citations remain unique
if multiple retained reports share a timestamp. No legacy Assignment number is
invented where one was not stored; use its work reference instead.

**There is no public MVCC old-snapshot API.** The pinned counters bound which
source documents are visited, but each ticket's retained cache is sampled in the
transaction that scans it, not reconstructed as of cutover. Reports/Assignments
already trimmed (including records trimmed between pinning and scanning) are
unavailable. Retained events carry `provenance: retained-backfill`. Status includes
phase, pinned watermark/counters, cursor and projection lag. The legacy coverage
label `journal-since-cutover` describes the authoritative journal transport;
status detail/backfill progress describes its retained-source enrichment. Neither
completion nor zero lag asserts complete pre-cutover history. No conversation,
transcript or owner-memory payload scans occur.

## Exact graph recall

`read_history_graph(ref, after?, limit?, watermark?)` returns bounded references
from durable per-reference links, independent of hot caches and the SQL index.
References include `ticket:k1`, `trigger:t1`, `thread:github:owner/repo#91`,
`work:123`, `assignment:k1:1`, and `report:k1:REPORT_KEY`. Fetch full payloads via
`read_history_event`. Continue with `nextCursor` as `after` and the **same**
`watermark`; stop when cursor reaches watermark. Ordering is link insertion order,
not chronological order: backfilled old records may be linked after newer ones.
Concurrent appends cannot move an existing page. Until receipt seeding/backfill
completes, graph coverage is partial, including for pre-existing journal records.

Live report/start/completion/input/end events retain thread references at commit;
follow/unsubscribe events preserve membership changes. Assignment pages join
start/report/completion using the monotonic stored number, with work pages as a
fallback. For legacy records, only stored relations can be recovered: thread
membership is the retained sample and old journal events may lack historical
thread/Assignment metadata. Follow ticket references for their full event pages;
do not infer historical membership from current subscriptions. Exact graph/event
reads remain available during projection failures/rebuild. Reports and artifact
URLs in typed payloads are indexed as text; no workspace crawling, artifact
existence check or separate artifact discovery is attempted.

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
