# Phase 1 — read-only iCloud context

Status: implementation handoff, not implemented. Read [README.md](README.md) for requirements, account-direct constraints, baseline, shared contracts and swarm coordination. This phase is independently shippable. It does not require standing rules, autonomous ticket admission, outbound email or calendar writes.

## Outcome and usage

From an existing authenticated Kaeno conversation, the owner can ask:

- “What do I owe people from my inbox?”
- “Who am I waiting on, and which conversations need a response?”
- “Find three 45-minute slots next week for the meeting discussed in this thread.”
- “Does this proposed time conflict with my calendar?”

Kaeno produces a private, cited answer. It distinguishes an incoming request, an owner commitment, a possible follow-up and an uncertain inference. A scheduling answer says whose availability was checked and what coverage is missing. It does not send messages, create drafts in iCloud, change flags, book events, accept invitations or create Apple Reminders.

First release: one configured iCloud account, selected Inbox/Sent mailboxes and selected calendars. Model the account namespace correctly from day one; do not build multi-owner organizational access. Other providers visible in Apple applications are not part of this integration.

## Grounding and alternatives

Read the common grounding in the index, plus current router prompt/tool policy and API authentication tests. Trace `loadEnvironment` named selectors → `KaenoExtension.readOnlyTools` → `routerToolPolicy` → native tool execution before adding read tools.

| Shape                                         | Complexity hidden / exposed                                                                          | Decision                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Mac companion using Mail automation/EventKit  | Hides provider auth but exposes device availability, TCC and local application state                 | Reject: violates the account-direct requirement.                       |
| Private iCloud.com session/browser automation | Hides protocol gaps but exposes 2FA/session expiry, brittle undocumented behavior and larger secrets | Reject, including as an automatic fallback.                            |
| Direct IMAP + CalDAV in a host extension      | Hides authentication, source identity, parsing, synchronization and freshness behind domain reads    | Choose; defer unsupported Reminders rather than weakening constraints. |

Prefer maintained protocol/MIME/iCalendar libraries after a small compatibility spike. Existing dependencies do not include these clients. Evaluate IMAP PEEK/read-only mode, XML parsing security, timezone/recurrence support, abort semantics and resource bounds before selecting packages. Do not handwrite a full IMAP or recurrence engine.

## Public surface and policy

Proposed native tools:

```text
icloud_status(connection)
icloud_mail_search(connection, mailboxScope?, query?, cursor?, limit?)
icloud_mail_read(messageRef, version?, cursor?, maxChars?)
icloud_mail_thread(threadRef, cursor?, limit?)
icloud_calendar_list(connection, cursor?, limit?)
icloud_calendar_events(calendarRefs, start, end, cursor?, limit?)
icloud_calendar_availability(calendarRefs, start, end, duration, constraints?)
```

These names are proposed. Define exact typed query fields: sender, recipient, time interval, text, and mailbox scope. No raw IMAP command, arbitrary DAV method/URL, filesystem path, SQL or scripting tool. Limits bound individual responses/work, not total retained knowledge. Reads include source refs, versions and coverage.

Use exact named availability/default selectors in host composition. Initially give private-context reads to the assistant only; workers receive the minimum needed facts in their brief. Do not add this extension wholesale to every coding worker. If later personal-assistant workers need access, make it an explicit narrower assignment with connection/resource checks, not an inherited host credential.

Mark only semantically read-only tools in `readOnlyTools`. Tools proposing durable changes are not read-only even when they make no provider writes. Administrative connect/disconnect/scope changes are authenticated owner API operations, never callable from source text or a model's read tool.

Proposed API port: list connection status/coverage, update allowed mailbox/calendar scopes with expected configuration version, and disconnect. The channel declares its own consumer-owned port; host injects the extension service. API responses contain no credentials. Do not turn this into a public unauthenticated connector endpoint.

## Connection and source state

Suggested SQL families owned solely by `src/extensions/icloud/store.ts`:

- `icloud_connections`: nonsecret account identity, configuration version, enabled capabilities/scopes and health.
- `icloud_sync_scopes`: mailbox/calendar identity, cursor/version tokens, coverage, last success, error category and retry time.
- `icloud_mail_messages` and mailbox memberships: source identity, headers, body reference/content version, flags and deletion state.
- `icloud_calendar_objects`: canonical collection/resource identity, ETag, original iCalendar text and typed normalized view.
- `icloud_thread_links`: evidence-backed message links, separately versioned from source membership.
- Derived search indexes and optional follow-through analysis cache keyed by source versions; not owner memory.

This is one feature-owned repository, not a second ORM/service stack. Version migrations and parameterize SQL. Use existing persistent `kaeno.sqlite` unless measurements justify another file. Retain full selected content or a reliable on-demand retrieval reference; never discard the rest of a body while claiming a continuation can read it.

Persist record upserts and their scope checkpoint in the same SQL transaction. A failed page does not advance past unseen records. Source notifications are hints; reconnect/reconcile covers lost notifications. Maintain per-scope generations so a stale concurrent sync cannot overwrite newer observations. Normally one sync loop per connection; reject overlapping ownership rather than running two writers accidentally.

### IMAP

1. Connect with certificate verification and host-managed credentials. Enumerate mailbox identities and special-use flags where supported; owner confirms Inbox/Sent scope rather than assuming English folder names.
2. Use protocol read-only mailbox selection and `BODY.PEEK`/equivalent for content. Never mark seen, archive, move, append, expunge or otherwise mutate account state.
3. Incremental identity is `(connection, mailbox identity, UIDVALIDITY, UID)`. Keep RFC Message-ID and References/In-Reply-To for linking, not global uniqueness/authorization. Missing/duplicate IDs and copied messages are valid cases.
4. Use advertised capabilities such as CONDSTORE/QRESYNC where available; support a correct UID-based reconciliation fallback. Do not require iCloud to implement every optimization. IDLE can reduce latency but does not replace reconnect/full membership reconciliation.
5. UIDVALIDITY reset, folder rename/move, expunge and mailbox removal trigger scoped reconciliation. Do not conclude an item was deleted because one transient search returned no matches. Avoid destructive cache deletion during incomplete scans.
6. Inbox **and Sent** coverage is essential for follow-through. With Inbox alone, “you have not replied” is an unsupported conclusion. Expose that limitation explicitly.
7. Account size must not make initial connection unbounded. Backfill in durable pages, prioritize a configured recent interval for first usability, and expose older-history coverage. The interval is a retrieval/backfill choice, not an undocumented storage TTL.

Thread construction prioritizes References/In-Reply-To plus contextual evidence. Subject-only grouping is a labeled fallback and must not merge unrelated conversations or attach an approval to the wrong thread. Sender headers and a matching owner address do not prove owner authority. Sent-folder membership/configured account addresses help analysis but are not an authenticated Kaeno command path.

### CalDAV

1. Discover principal, calendar home and collections. Keep collection privileges, supported components and scheduling capabilities. Do not assume public/subscribed/shared calendars are writable.
2. Bound initial reads to a requested interval, preserving a coverage contract. Use sync tokens/ETags when supported, with safe rescan fallback after token invalidation.
3. Parse iCalendar correctly: UID, RECURRENCE-ID, RRULE, RDATE, EXDATE, detached/cancelled instances, floating times, all-day dates, VTIMEZONE, transparency and event status. Expand recurrence only within bounded intervals and computation budgets.
4. Preserve source calendar/resource/ETag/occurrence identity. Do not identify a recurring occurrence by title and local time alone.
5. Availability combines all selected relevant calendar scopes. Missing access/failed sync means incomplete availability, not free time. Re-read affected source intervals when freshness requirements demand it.
6. An owner's calendar does not reveal every attendee's free/busy. State “free on your selected calendars,” not “everyone is available,” unless another explicitly supported source proves it.

CalDAV may refer to account shard hosts. Follow only validated HTTPS iCloud service discovery targets, with a deliberate allowlist and credential-forwarding rules. Reject arbitrary/private-network URLs, downgrade redirects, cross-provider destinations and XML external entities. Agent-supplied text can never become the authenticated request origin. Bound XML/MIME/iCalendar sizes, recurrence expansion and parsing time.

## Workflow: inbox follow-through

Build the useful experience from retrieved evidence, not a generic permanent tasks database:

```ts
type FollowUp = {
  kind:
    "reply-needed" | "waiting-on-other" | "possible-commitment" | "deadline";
  title: string;
  evidence: EvidenceRef[];
  confidence: "explicit" | "inferred" | "uncertain";
  due?: { instant?: string; localDate?: string; timeZone: string };
  coverage: Coverage;
};
```

Derive explicit direction and dates conservatively. Resolve “next Friday” against the original message date and relevant timezone, not the date of analysis. Separate a request from acceptance and distinguish superseded/fulfilled messages. A recent reply in Sent can resolve a candidate; flag unresolved ambiguity rather than fabricate completion.

On-demand analysis is authorized by the current owner request. A scheduled digest may use the existing owner-approved routine mechanism. Incoming mail in phase 1 only refreshes source state; it cannot create tasks or send unsolicited notifications. Persisting inferred candidates is optional and versioned/rebuildable, not equivalent to creating reminders or saving owner facts.

## Workflow: scheduling

Inputs: referenced email discussion, duration, requested interval, timezone, working hours/buffers and selected calendars. Owner instruction outranks extracted suggestions; ambiguous timezone/date/participants requires clarification.

Compute intervals deterministically from parsed source state. Use the model to interpret requests and explain choices, not to invent calendar arithmetic. Return a ranked small set of slots with exact dates/timezones, checked scopes, `asOf`, and conflicts/unknowns. Tentative events and configurable buffers need explicit policy. Transparent events do not automatically block; all-day and DST transitions need correct semantics.

“Schedule” in phase 1 means **suggest**, with an explicit “nothing booked or sent.” Do not create a temporary hold or invitation as a hidden side effect. Private conflict titles are not included in a proposed external message by default.

## Privacy, failure and lifecycle

- Source reads remain possible without Mail/Calendar apps or any personal device being online. The only network dependency is the iCloud account service.
- Connection failure becomes degraded/reauth-required with bounded backoff, not endless LLM retries. A credential failure does not erase cached records or claim current coverage.
- Disabled/revoked connection gates new reads immediately, including old WORK bindings. Previously returned excerpts may remain in conversation history; say so accurately.
- Do not download remote HTML images, tracking pixels or attachments on render. Parse plain text safely and preserve useful citation metadata. Handle MIME encodings and malformed messages without executing content.
- Startup recovery validates nonsecret bindings/configuration before polling. Runtime `start` uses the existing abort/cleanup contract; no orphan intervals or sockets after close.
- Rate-limit/backoff per provider/connection; one failing calendar must not prevent unrelated mailbox reads or falsely mark the entire account current.
- Search indexes and summaries must respect scope removal/source deletion and not leak records across account namespaces. Privacy purge has an explicit durable cleanup state; do not promise deletion from backups/immutable conversations.

## Implementation sequence

1. **Feasibility gate:** verify official current authentication/service requirements and perform opt-in, credential-redacted live IMAP/CalDAV reads. Record capabilities, privileges and read-only behavior. Reminders remains explicitly unsupported.
2. Build configuration, secret resolution, connection health, SQL migration and protocol clients against local test servers/recorded sanitized fixtures. No tool registration or writes yet.
3. Implement resumable ingestion and query coverage. Test restart/partial pages/invalid cursors before semantic features.
4. Register exact assistant read tools and authenticated connection status/scope API via host composition. Reuse current policy; do not wait for new admission code.
5. Implement follow-through and scheduling explanation workflow, with source citations and confidence. Keep inference out of the sync loop.
6. Add an opt-in scheduled digest through existing routines, if desired. It is owner-approved scheduled analysis, not unsolicited event delegation.
7. Document setup, required iCloud account features, secret rotation, recovery, scope/retention and explicit omissions.

## Tests and acceptance

- Protocol trace proves read-only selection/PEEK and **no** STORE, APPEND, MOVE, EXPUNGE, SMTP, DAV PUT/DELETE or invitation response. Verify unread state unchanged using a separately authorized test harness; do not mutate a real mailbox merely to prepare a test.
- Two mailboxes with the same UID, duplicate/missing Message-IDs, mailbox rename and UIDVALIDITY reset retain distinct source identities. Sent evidence prevents false “you owe a reply.”
- Crash at every page/checkpoint boundary and reopen SQLite; records converge without skipping or losing coverage. Concurrent stale sync cannot overwrite newer state.
- Recurring event exceptions, cancellation, all-day dates, DST, floating times and shared read-only calendars yield correct bounded availability. Unknown coverage is never rendered as free time.
- Bodies beyond one tool page remain accessible with consistent versions; malformed/huge MIME/XML and pathological recurrences are bounded.
- Prompt-injected email/calendar descriptions cannot write memory, start unapproved work, enable tools or change account scope. Header-spoofed owner messages confer no authority.
- Every follow-through item cites evidence; ambiguous acceptance/date/thread grouping is explicit. No Apple Reminder or iCloud draft exists as a side effect.
- Run `npm run verify` and opt-in live read tests from the cluster/runtime while the owner's Mac is off. Assert selected messages and calendar occurrences match expected iCloud source state.

Done means useful inbox/scheduling answers backed by account-direct data and accurate freshness, not merely successful authentication or a mocked search result.
