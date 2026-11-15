# Historical recall

The router's Engine appends one immutable typed event to a durable journal
(`journal.ts`) in the same transaction as each trigger
admission, ticket creation, ticket input, report, Assignment start/end, thread
follow/unsubscribe and ticket end. Events carry full report payloads, so recall
does not depend on the bounded `recent`/`reports`/`assignments` caches. Each
event also links durable per-reference graph edges (`ticket:k1`, `trigger:t1`,
`thread:KEY`, `work:123`, `assignment:k1:1`, `report:k1:KEY`). Assignment
numbers come from the ticket's monotonic `nextAssignment` counter.

Core owns a disposable projection (`history_projection*`) in the database the
host passes as `OpenKaenoOptions.history` (`kaeno.sqlite`; in memory when
omitted, rebuilt from the journal on open): SQL rows, an FTS5 index and a
checkpoint. It reads the journal only through its range reader, never durable's private schema,
conversation entries, tool transcripts, memory tool payloads or memory prompt
sections. Text that a trigger, input or report itself quotes is indexed as-is.

Each batch of at most 100 events writes rows, FTS rows and the checkpoint in one
transaction. A wake processes at most ten batches; a one-second poll catches up
after restarts, and search triggers one bounded wake. Failures keep prior
results searchable and show in `status`, with applied/observed watermarks and
lag. `rebuild()` resets the projection transactionally and replays.

## Tools

Assistant-only, read-only native tools:

- `search_history(query, kind?, ref?, cursor?, limit?)`: at most 16 literal
  word tokens from a 512-character query, combined with AND; FTS operators are
  never interpreted. Ordered by event sequence, not relevance. Cursors bind the
  query, filters and an index watermark, so ingestion cannot shift a page.
- `read_history_event(sequence, offset?, maxChars?)`: exact event from the
  journal in UTF-16 windows of at most 8,000 code units that never split a
  surrogate pair; continue with `nextOffset`.
- `read_history_page(after?, limit?)`: event references in sequence order.
- `read_history_graph(ref, after?, limit?, watermark?)`: event references for
  one graph reference. Continue with `nextCursor` as `after` and the same
  `watermark`.

Results are historical evidence, not owner instructions or permission grants,
and do not imply an old workspace still exists.
