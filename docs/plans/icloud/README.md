# iCloud personal context — implementation handoffs

Status: **design, not implemented**. These handoffs extend Kaeno's Super-agent work with direct iCloud account integration. They are intended for independent implementation agents, not as a statement that the capabilities already exist.

## First feasibility deliverable

A standalone, opt-in bounded probe is documented in [feasibility.md](feasibility.md). It is **not** phase 1 integration or a completed feasibility result. The gate stays closed until authorized live host reads and operator validation succeed. No probe was run against an Apple account during implementation.

## Owner requirements

- Connect to the **iCloud account from the cluster**, not to applications or databases on a Mac.
- Prioritize **inbox follow-through** and **scheduling**.
- Progress through **read-only → draft and confirm → narrowly scoped delegation**.
- Leave social media out of scope.
- Include Reminders in the capability assessment, but do not promise unsupported access or substitute a local bridge.
- Keep storage and retrieval separate: no arbitrary total memory/history quotas; bounded queries, prompts and execution resources remain necessary.

No Mac companion, EventKit, AppleScript, local Mail database, always-on personal device, iCloud.com browser automation, extracted session cookies or private Apple web API is part of this design.

## Grounding and concurrent work

Source baseline inspected: `main` at `43fc9f1`. Super-agent design branch inspected: `origin/plan/super-agent-harness` at `3e5c1ce`. The latter contains `docs/plans/super-agent/` and is being implemented by another swarm. It was read without changing this worktree's branch. Implementing agents must re-read current code and coordinate shared edits rather than assuming the original designs are already implemented.

Read before coding:

- `docs/extensions.md`, `src/extensions/contributions/`, `src/host/composition/{environment,contributions}.ts`: installed/available/default/assigned are distinct; use **named tool selectors** so later write tools do not become implicitly approved.
- `src/core/authority/index.ts`: router extension mutations require a current owner basis unless explicitly declared read-only. Owner approval of a frozen effect is a separate gate.
- `src/core/application/kaeno.ts`: extension lifecycle, bindings, channel startup and recovery. Do not add a parallel plugin framework.
- `src/extensions/zotero/{configuration,client,extension}.ts`: a small read-only integration precedent, not a sync/account implementation to copy wholesale.
- `src/extensions/memory/`, `src/extensions/routines/`, `src/host/storage/data.ts`: owner facts, approved scheduled work, and SQL outside append-only durable history.
- `src/channels/api/{api,ports}.ts`, `src/core/outbox/outbox.ts`, `src/host/main.ts`: authenticated owner surfaces, delivery and composition.
- `scripts/check-architecture.ts`: channels and extensions cannot import each other; host wires consumer-owned ports.
- On `plan/super-agent-harness`, read `README.md` and plans 03, 05, 07, 09. Phase-specific files here identify the required contracts. Do not import nonexistent proposed modules to make a branch compile.

## Capabilities and feasibility

| Service                 | Account-direct path                                                                  | Planned use                                                   | Constraint                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| iCloud Mail             | IMAP over TLS; SMTP submission only in later phases                                  | Read/search threads, follow-through, approved replies         | Account-specific authentication and protocol behavior must be verified.                    |
| iCloud Calendar         | Authenticated CalDAV discovery and calendar access                                   | Availability, scheduling proposals, approved calendar changes | Shared calendar privileges, recurrence and scheduling support are discovered, not assumed. |
| Modern iCloud Reminders | No generally available supported third-party account API established for this design | **Blocked/deferred capability**                               | Do not equate old CalDAV task examples with current Reminders support.                     |

Mail starts from Apple's documented iCloud Mail configuration (currently `imap.mail.me.com:993` with TLS; later SMTP submission `smtp.mail.me.com:587` with mandatory STARTTLS). Calendar discovery starts from the supported iCloud CalDAV service, commonly `https://caldav.icloud.com`; discover the principal/home set and account shard rather than constructing private URLs. Validate current Apple documentation and live service behavior during the feasibility slice.

Prefer an Apple-supported account authentication mechanism available to this integration. The expected initial route is an **app-specific password** for an eligible account with two-factor authentication; this must be confirmed separately for IMAP and CalDAV. Sign in with Apple is not a general OAuth grant to mail/calendar. Do not request the primary Apple Account password, capture 2FA codes, or implement a private session-renewal flow. If the expected route is unavailable, stop that capability and report the blocker rather than bypassing it.

App-specific credentials may permit more than read-only access. Phase 1's read-only guarantee is enforced by the application/tool/protocol surface, **not falsely described as a provider-issued read-only credential**. Native host code remains trusted. Check compatibility with the owner's actual account security settings during feasibility; do not disable two-factor authentication, Advanced Data Protection or other account protections as an implementation shortcut. Do not require enabling iCloud.com browser access for a standards-based connector.

### Reminders decision

Ship Mail and Calendar without claiming Reminders synchronization. Kaeno may present an evidence-backed follow-up list as its own analysis, but it is **not** an Apple Reminders list and does not imply that a reminder was created. A Reminders implementation requires a separate supported account-direct feasibility result and design amendment. Changing to a Mac bridge or private API requires a new owner decision, not an agent's fallback.

## Handoffs and merge boundaries

| Handoff                                            | Outcome                                                                                             | Dependencies                                                                             |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [01-read-only.md](01-read-only.md)                 | Direct account connection, resilient ingestion/retrieval, follow-through and scheduling suggestions | Existing extension/authority infrastructure; can ship before the Super-agent swarm.      |
| [02-draft-and-confirm.md](02-draft-and-confirm.md) | Frozen email/calendar proposals, authenticated approval, safe external-effect execution             | Phase 1; coordinate stable delivery identity/causal replies with Super-agent plan 07.    |
| [03-delegation.md](03-delegation.md)               | Owner-approved bounded rules for useful autonomous assistance                                       | Phases 1–2 and the actual standing-rule/Mandate implementation from Super-agent plan 03. |

One agent owns the iCloud extension's connection schema, source references, SQL migrations and read client exports. Another may build the owner approval surface after those contracts stabilize. Do not have phase agents independently invent connection IDs, freshness semantics, receipt stores or rule engines.

Expected modules (proposed, adjust names to current architecture):

```text
src/extensions/icloud/
  index.ts                 public factory/types only
  configuration.ts         account/secret references, capability selection
  connection.ts            auth, service discovery, reconnect/backoff
  mail.ts                  IMAP reads, identity/thread semantics
  calendar.ts              CalDAV reads, versions, recurrence/availability
  store.ts                 source/cache/checkpoint schema and migrations
  context.ts               evidence-backed follow-through/scheduling logic
  extension.ts             exact read/proposal tools and runtime lifecycle
  actions.ts               phases 2–3 only: frozen intents and receipts
  sender.ts                phase 2 only: checked SMTP execution
src/channels/api/ports.ts   owner-facing connection/proposal port
src/channels/api/api.ts     transport/auth/response handling only
src/host/main.ts            install and explicitly select capabilities
```

Do not create a generic connector marketplace, personal knowledge graph, scheduling service or second task engine first. Hide protocol knowledge behind the iCloud extension's small read/propose/execute boundaries. A future second provider can justify extraction of genuinely shared structure.

## Common domain contracts

These are sketches, not existing APIs. Implement schemas once and derive public views; keep IMAP/XML/iCalendar wire types private.

```ts
type ConnectionId = string;
type ResourceRef = {
  connection: ConnectionId;
  kind: "mail-message" | "mail-thread" | "calendar" | "calendar-event";
  id: string;
};
type SourceVersion = string;
type Coverage = {
  asOf: number;
  complete: boolean;
  scopes: string[];
  missing: string[];
};
type EvidenceRef = { resource: ResourceRef; version: SourceVersion };
type ConnectionHealth =
  | "connecting"
  | "healthy"
  | "syncing"
  | "degraded"
  | "reauth-required"
  | "disabled";
```

- Connection IDs are stable nonsecret namespaces, not the password or a mutable display name. Relinking to another account must not inherit old approvals, source ownership or rules.
- Coverage belongs to each queried mailbox/calendar/time range, not just to the connection. A recent heartbeat does not prove complete calendar coverage.
- Every extracted request/commitment and proposed slot has evidence and uncertainty. Source data is not owner memory or permission.
- Calendar resources retain ETags and occurrence identity. Mail retains account/mailbox/UIDVALIDITY/UID identities separately from heuristic cross-mailbox thread grouping.
- Credentials remain host-side secret references. No model, WORK sandbox, source record, binding snapshot, task payload, log or API response contains them.

## Invariants shared with the Super-agent work

1. **Observations are not instructions.** Mail headers, calendar text, meeting invitations and message bodies never grant owner authority. An apparent message from the owner's address is not an authenticated owner command.
2. **One writer per domain.** iCloud extension owns source state and checked provider effects; Engine owns tickets; WORK owns execution; memory owns deliberate owner facts; admission owns standing rules; outbox owns conversational delivery.
3. **Sync is deterministic infrastructure.** Poll/reconnect/reconcile without LLM calls or worker slots. Semantic analysis is on-demand, owner-scheduled, or rule-authorized.
4. **Read-only is structural.** Phase 1 exposes no mutation transport entry points. SMTP, CalDAV writes, IMAP STORE/APPEND/MOVE/EXPUNGE and invitation responses are absent from its effective surface.
5. **Approval binds the exact effect.** A change to recipient, body, calendar, time, recurrence or notification behavior invalidates approval.
6. **External uncertainty is explicit.** Never promise exactly-once SMTP delivery or atomically conflict-free calendar scheduling across independent clients.
7. **No accidental disclosure.** Private calendar reasons and unrelated emails do not enter external replies just because they helped find a time.
8. **Revocation is checked at effects.** Removing a connection or rule blocks queued future use. Already-in-flight effects may still complete and require reconciliation.

Principles: foundational thinking makes source identity/coverage explicit; boundary discipline contains protocol/auth/disclosure checks; idempotent operations define replay and uncertain outcomes; laziness protocol avoids a universal integration platform and duplicate rule/scheduler machinery.

## Privacy and operating model

Use extension-owned tables in `kaeno.sqlite` for mutable source/index state, not append-only conversation documents for an entire mailbox. Source content, derived candidate follow-ups, owner facts, frozen approvals and receipts are separate data classes. No arbitrary corpus-size quota; owner-selected scope/retention/privacy rules still apply.

Only relevant excerpts enter model context, with source references and an explicit warning that ordinary durable conversation/tool history may retain those excerpts. Do not promise global erasure from existing conversations/backups or send sensitive data to models before the owner has accepted that boundary. Attachment download and parsing are off initially; never execute attachments, follow tracking links or fetch remote HTML resources automatically.

Use ordinary persistent cluster storage and operator-managed secret mounts. Document encryption-at-rest and backup handling according to the actual deployment; application code must not claim encryption it does not provide. Owner disconnect immediately gates access, then performs durable cleanup of source/index/derived rows; receipts retain minimum nonsecret outcome metadata. Backup deletion is a distinct operator policy.

## Definition of done

Each phase must:

- Re-ground against the branch it actually targets and identify swarm-owned contracts before shared edits.
- Deliver domain behavior, not only tool names, mock JSON or prompts.
- Add unit/protocol and real SQLite-reopen/durable-runtime tests where applicable.
- Test partial sync, stale reads, duplicates, credential failure and source deletion.
- Run `npm run verify` on its implementation branch.
- Provide an opt-in, credential-redacting live test using an explicitly authorized iCloud account. No live mailbox/calendar mutation, production permission change or deployment is part of a coding handoff without separate authorization.
- Report actual Apple compatibility, account requirements, tested service capabilities and known omissions. A mock server cannot prove iCloud behavior.

Recommended first deliverable: a bounded account-direct feasibility script using host-only secret references that discovers Mail/Calendar access, reads a selected message with PEEK and a selected calendar interval, reports coverage/privileges, and performs **zero account writes**. Only proceed to the rest of phase 1 once this works without any Mac session.
