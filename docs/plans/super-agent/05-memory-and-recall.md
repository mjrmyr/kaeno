# Assessment 5 — scalable owner memory and historical recall

Status: partially implemented — typed journal, bounded lexical projection, resumable retained-source backfill and exact graph pages are integrated; see coverage limitations below and the history README. Owner-memory/application integration is tracked by the parent implementation. See [README.md](README.md) and [historical recall](../../../src/extensions/history/README.md) for actual coverage. Baseline: `d4043e8`. Read [README.md](README.md). This is about semantic memory and discoverable history, not retaining every live sandbox forever. Cluster storage is available: remove arbitrary product storage quotas instead of treating model context as the storage system.

## Problem and outcome

Kaeno currently keeps at most 30 preferences and 200 facts, renders every preference and fact title into every router prompt, and loads the entire memory table to read or mutate one record. Router recall uses short recent-event rings and ticket arrays. Old data may remain in durable history but cannot reliably be found from a vague description.

Deliver two complementary capabilities:

1. Owner memory with no fixed entry-count or age quota, targeted SQL reads/writes, paginated long bodies, and lexical search.
2. Searchable historical tickets, events, reports and artifact references, with complete graph/pagination recall independent of hot caches and ticket execution lifetime.

Storage may grow with use. **Prompt size, query output, ingestion rate and execution resource consumption must still be bounded.** There is no design that puts unlimited preferences into a finite model context. Make relevance/coverage explicit rather than quietly truncating behavior instructions.

## Grounding

Read in full:

- `src/extensions/memory/{memory,store,service,extension}.ts`, including `assertCapacity`, `store.read`, `mutate`, prompt generation and replay IDs.
- `src/core/router/{model,engine,render,tools}.ts`: recent rings, report/Assignment trimming, pending inputs, `recall`, `listTickets`, `pumpOnce`, `createTicket`.
- `src/channels/api/{api,ports}.ts`: existing list/get/update/delete API.
- `src/host/storage/data.ts`: two SQLite databases.
- `src/core/durable/` and installed pi-durable document/entry scan APIs. Use public APIs; never query pi-durable's private SQLite schema.
- `docs/continuity.md`, `docs/routing.md`, memory/render tests and `test/integration/{memory,routing,ticket-workspaces-restart}.test.ts`.

Memory is deliberately outside append-only `durable.sqlite`. Its store enables `secure_delete` and uses rollback journaling so forgetting can remove the owner-memory row. Conversation history can still contain copies; existing docs explicitly acknowledge that limitation. Preserve owner-only writes and worker exclusion.

Historical source retention is not equivalent to discoverability. Current ticket Assignment numbering uses array length; merely keeping a trimmed array can cause identifiers to repeat after enough runs. Resolve counters independently of history in this work.

## Usage first

- Owner: “Remember that project Orion uses repository X.” The existing `memory_save` workflow continues; saving entry 201 is no longer rejected.
- Months later, from any channel: “What happened with that Orion CI fix?” Router searches history and memory, receives compact ranked hits with stable object IDs and citations, then recalls exact records or pages.
- Owner opens a paginated memory API, edits one fact with expected version, or forgets it. No full-table materialization and no all-title prompt.
- An old ticket remains searchable after execution ended and its workspace was cleaned up. Recall clearly distinguishes stored conclusions from a still-available checkout.

Proposed tools:

```text
memory_search(query, kind?, cursor?, limit?)
memory_read(id, offset?, maxChars?)
memory_save(kind, title?, text, replaces?, expectedVersion?)
memory_forget(id)
search_history(query, filters?, cursor?, limit?)
recall(ref, cursor?, offset?, limit?)
```

Preserve current tool names where possible. If replacing the existing multi-ID read shape, update profiles, saved-definition compatibility and tests deliberately; do not leave two competing memory read paths. Transport/body safety limits remain, with an owner API streaming/chunked ingestion path for large documents if needed. A per-call upload limit is not a total memory quota.

## Alternatives and synthesis

| Shape                                                                   | Depth and consequences                                                                                           | Decision                                       |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Remove counts and keep the global prompt/table snapshot                 | Exposes dataset size to every turn/read/write; prompt and mutation costs grow without bound                      | Reject.                                        |
| Put everything in a vector database                                     | Hides similarity search but introduces another authority, deletion pipeline and weak exact-ID/temporal retrieval | Defer semantic indexing; not the base storage. |
| SQL-authoritative owner memory + rebuildable historical/FTS projections | Hides indexing/cursors behind small search/read operations; exact records remain authoritative                   | Choose.                                        |

Start with SQLite FTS5 on persistent storage. It is suitable for owner-scale data and avoids a new service. Benchmark ingestion/query latency before choosing a separate database. Embeddings may later be an additional derived index, never the source of truth.

## Proposed storage and interfaces

```ts
type MemoryRecord = {
  id: string;
  kind: "preference" | "memory";
  title: string | null;
  text: string;
  version: number;
  createdAt: number;
  updatedAt: number;
};
type SearchHit = {
  ref: string;
  title: string;
  excerpt: string;
  updatedAt: number;
  citation: string;
};
type Page<T> = { items: T[]; nextCursor?: string };
interface MemoryRepository {
  get(id: string): MemoryRecord | undefined;
  list(query: MemoryListQuery): Page<MemorySummary>;
  search(query: MemorySearchQuery): Page<SearchHit>;
  save(operation: MemorySave): MemoryRecord;
  forget(id: string, operationId: string): { removed: boolean };
}
```

Types omitted above (`MemorySave`, search/list queries) must be concrete in implementation and include expected-version/idempotency information. No callback receiving the whole dataset. `store.ts` owns row operations, transactions and FTS maintenance. `memory.ts` keeps pure validation/rendering. Service and extension call repository operations directly.

### Owner-memory tables

Evolve `memory_entries` in place, preserving existing IDs/kinds/text. Add timestamps/version and a durable operation receipt table keyed by tool invocation, separate from content. Do not derive replay suppression solely from row existence: forgetting a memory and then replaying an old save must not resurrect it. Receipts/tombstones retain identifiers and outcome metadata, never forgotten text.

Build an FTS index for titles/bodies and transactional insert/update/delete maintenance. Parameterize SQL; treat query text as user input, escape or parse FTS operators, and bound computational cost. Stable pagination must include rank plus a deterministic tie-breaker or a snapshot watermark; do not promise stable pagination over changing rank scores without defining it.

Store large bodies as text initially and return byte/character-window references. Choose one offset unit (UTF-16 code units matches existing JS behavior) and document it. Do not silently split surrogate pairs or return a continuation into a different version: a read reference includes the entry version, and stale pages return a typed version conflict.

### Prompt assembly

Replace the unbounded index with:

- Fixed memory tool instructions and overall counts/version.
- A bounded set of relevant preferences/facts found for the current owner request, plus explicit `memory_search` for deeper retrieval.
- A small owner-controlled **always-active instruction set**, separate from the unbounded memory corpus. Existing preferences migrate into this set only if the entire set fits its declared prompt budget. Overflow requires owner-visible resolution, not silent loss.

Store all preferences without a count cap. Preferences outside the always-active set are contextually retrieved guidance, not guaranteed universally applied policy. Communicate this distinction in tools and owner API. Never promote memory into standing authorization; plan 03's approved rules are a different domain.

For startup migration, keep existing preferences universally active when they fit, as they normally will under today's small limits. If an embedding/provider has an unusually small budget, fail the configuration with a useful coverage report instead of deleting records. Later always-active additions that exceed budget are stored but cannot be activated until the owner resolves the conflict.

Relevant retrieval should run from trusted current request content, not every worker log line. Show provenance and classify retrieved text as owner guidance versus untrusted historical evidence. Workers still cannot search owner memory; the router shares only task-relevant facts in the note.

### Historical journal and projection

Do not replace Engine's record ownership or copy all growing arrays into another giant document.

- Add an immutable `HistoryEvent` document family and monotonic `HistoryHead` in durable storage. Engine appends one small typed event in the same transaction as each trigger admission, ticket transition, input reference, report and Assignment lifecycle change. Each journal record stores full report payload or a durable payload reference, not a soon-to-be-trimmed array offset.
- Sequence IDs are explicit counters, not array positions or timestamps. Store `nextAssignment`/equivalent independently on tickets; hot arrays can remain bounded caches.
- `src/extensions/history/` owns a derived SQL/FTS index in `kaeno.sqlite` (or a dedicated projection file only if operational measurements justify it). It scans durable journal records through a core read port and checkpoints its applied sequence in the same SQL transaction as indexed rows. No raw durable SQLite queries.
- Core exposes a narrow journal range reader and exact history-object reader. The extension owns indexing/search; channels get consumer-owned ports via host composition. Router search tools are installed read-only native contributions.
- An independent projector wakes on commits but also polls/checks the journal on restart; commit callbacks are an optimization, not a durable delivery guarantee.
- Search hits reference canonical Triggers/tickets/reports/Assignments and artifact URLs/IDs. Reports and Assignment pages resolve from the immutable journal, not current rings. Thread history has cursor pagination; `recent` remains a hot convenience.
- Artifact identity initially comes from typed publication/tool outcomes and explicit report references. Do not silently crawl arbitrary workspace files or ingest credentials. Extend through narrow contribution readers later if needed.

Index owner-memory facts separately from historical evidence. Search scopes must not turn a worker report into an owner fact or permission. Historical summaries are derived, cited, replaceable aids; exact source remains retrievable.

### Pending inputs are not a cache

Current `pending` trimming needs special treatment: queued unconsumed owner events must never be dropped to keep an array short. Move pending membership to durable per-input records/queue pages if necessary; use acknowledgement state and stable order. Retention removal applies to projections/caches, never undelivered work. Coordinate Engine edits with plan 03.

## Recovery, migration and privacy

1. Back up both SQLite databases together. Add versioned, transactional memory schema migration; do not reset data or reinterpret existing IDs.
2. Backfill existing Trigger/Thread/ticket documents through public scans at a consistent watermark. Backfill current reports/Assignments and conversation entries available through public APIs. Record provenance/coverage: already-trimmed records may not be reconstructible through supported APIs. Do not claim full recovery of information no longer accessible.
3. Establish the new journal cutover atomically before resuming Engine. Backfill and concurrent journal processing deduplicate by canonical source identity. Index completion watermark makes coverage visible.
4. Projection crash before commit replays; after commit starts from the saved sequence. Rebuild can run beside the old index and atomically switch after catching up. Search reports lag, not false absence.
5. Forget removes owner content from base rows, FTS/chunks and any derived caches in one database transaction. Clear in-process caches by version. Feature-test FTS5 secure-deletion behavior on the actual Node/SQLite build: `PRAGMA secure_delete` alone must not be assumed to erase FTS shadow segments. Use supported FTS secure deletion/rebuild where needed, or omit body FTS until erasure is proven.
6. Test forgotten unique strings against all live memory/index files after close/reopen. Backups, filesystem snapshots, discarded volumes and copies already in append-only conversations are separate retention scopes; document them accurately.
7. History indexing must exclude owner-memory save/read payloads and memory prompt sections from the searchable projection to avoid creating another live copy of forgotten facts. Existing conversation copies remain a documented limitation, not a basis for indexing them again. Do not call owner memory “globally erased.”

No TTL-based deletion of historical conclusions by default. Ending a ticket still releases compute and workspace resources according to existing lifecycle. Unlimited historical storage does not imply keeping browser processes or every PVC indefinitely.

## Implementation sequence

1. Replace snapshot-style owner-memory operations with targeted SQL and replay receipts; preserve behavior/IDs. Test 10,000+ facts without prompt rendering all titles.
2. Add FTS search, paginated list/read and versioned edits. Remove count quotas and the 4,000-character storage assumption; retain explicit per-request limits and continuation reads.
3. Replace prompt index with bounded retrieval and explicit always-active coverage. Update owner API and docs together; remove stale “unauthenticated API” wording in continuity docs.
4. Add journal/counters and durable pending-input treatment. Add complete report/Assignment/Thread history reads before building search UX.
5. Backfill and implement replayable history projection, artifact indexing and router history search. Expose index status/coverage.
6. Benchmark and run recall-quality evaluation. Add embeddings only if lexical tests show a concrete retrieval gap; use a derived, deletable index and retain exact search as fallback.

## Verification and acceptance

- More than 30 preferences/200 facts are stored; reads/writes do not scan the entire corpus. Large bodies read in version-consistent pages.
- Owner-only mutation and worker exclusion remain enforced. Reports/candidates cannot write facts, activate guidance or grant permissions.
- Forgotten facts do not resurrect on a replayed save; indexing and restore tests cover operation receipts.
- Search after close/reopen finds months-old ticket/report by project/repo/PR terms after compaction, cache eviction and ticket end.
- More than 50 Assignments have unique increasing keys; no earlier work is mistakenly reused. Thousands of queued inputs remain deliverable in order.
- Index lag, reindex, interrupted migration and duplicate journal delivery preserve canonical data and produce visible coverage.
- FTS erasure test uses actual SQLite files, not a mocked repository. Injection/operator-heavy search input cannot escape queries or cause unbounded result output.
- Seed at least 100,000 synthetic history events and 10,000 memories, measure p50/p95 query latency, index size, backfill time and prompt tokens. Choose and document a staging target (e.g. p95 under 250 ms for indexed local queries) based on actual cluster hardware, not a universal promise.
- `npm run verify`, plus a staging backup/restore/reindex and vague-description recall exercise with actual model calls. Deterministic tests prove mechanics; a curated paraphrase/temporal recall set measures retrieval usefulness.

## Tradeoffs and open questions

We accept eventual consistency for historical search in exchange for keeping durable state authoritative and avoiding a cross-database transaction fantasy. Exact-ID reads remain available during index lag. We choose lexical search first; semantic retrieval can follow evidence. Do we need user-uploaded binary document memory now? Default no: accept large text and stable artifact references, not a new object-storage product. The owner must choose backup/snapshot retention separately from in-app forgetting.
