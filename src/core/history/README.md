# Historical recall

The router's Engine appends one immutable typed event to a durable journal
(`journal.ts`) in the same transaction as each trigger
admission, ticket creation, ticket input, report, Assignment start/end, thread
follow/unsubscribe and ticket end. Events carry full report payloads, so recall
does not depend on the bounded `recent`/`reports`/`assignments` caches. Assignment
numbers come from the ticket's monotonic `nextAssignment` counter.

Core owns a disposable projection (`history_projection*`) in the database the
host must pass as `OpenKaenoOptions.history` (`kaeno.sqlite` in production): SQL rows, an FTS5 index and a
checkpoint, plus every reference an event touches (`ticket:k1`, `trigger:t1`,
`thread:KEY`, `agent:123`, `assignment:k1:1`, `report:k1:KEY`). It reads the journal only through its range reader, never durable's private schema,
conversation entries, tool transcripts, memory tool payloads or memory prompt
sections. Text that a trigger, input or report itself quotes is indexed as-is.

Each batch of at most 100 events writes rows, FTS rows and the checkpoint in one
transaction. A wake processes at most ten batches; a one-second poll catches up
after restarts, and search triggers one bounded wake. Failures keep prior
results searchable and show in `status`, with applied/observed watermarks and
lag. The projection is disposable: dropping the `history_projection*` tables
makes the next start rebuild it from the journal.

## Tools

Assistant-only, read-only native tools:

- `search_history(query, kind?, ref?, cursor?, limit?)`: at most 16 literal
  word tokens from a 512-character query, combined with AND; FTS operators are
  never interpreted. Ordered by event sequence, not relevance. Cursors bind the
  query, filters and an index watermark, so ingestion cannot shift a page.
  With a `ref` or `kind`, an empty query lists every matching event.
- `read_history_event(sequence, offset?, maxChars?)`: exact event from the
  journal in UTF-16 windows of at most 8,000 code units that never split a
  surrogate pair; continue with `nextOffset`.
- `read_history_page(after?, limit?)`: event references in sequence order.

Results are historical evidence, not owner instructions or permission grants,
and do not imply an old workspace still exists.
