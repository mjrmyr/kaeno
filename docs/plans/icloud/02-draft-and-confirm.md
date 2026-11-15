# Phase 2 — draft, confirm, and execute exact iCloud actions

Status: implementation handoff, not implemented. Read [README.md](README.md) and [01-read-only.md](01-read-only.md). This phase adds carefully approved writes; it does not authorize unsolicited decisions or autonomous delegation.

## Outcome and usage

1. Owner: “Reply to this conversation with those three times.”
2. Kaeno prepares a **Kaeno-local draft**, showing sender, To/Cc/Bcc, exact body, source conversation and proposed slots. Nothing is sent or saved into iCloud Drafts yet.
3. Owner approves this exact revision through an authenticated owner surface.
4. The checked executor revalidates connection, source state, approval and effect scope, submits once, and records sent/failed/uncertain outcome.
5. If availability changed, Kaeno invalidates/revises the proposal and asks again. It does not silently change the approved text or time.

For calendar actions, start with private, non-recurring blocks on an explicitly selected owner-controlled calendar: create, move, or cancel a standalone block after approval. New attendee invitations, invitation acceptance/decline, shared-calendar changes and recurring-series mutations are separately gated capabilities, **not incidental side effects of a generic event tool**.

This makes scheduling useful through approved availability replies and private holds before claiming full meeting-organizer support. “Booked” means the calendar write was confirmed; “invited” is not said unless an invitation capability actually executed.

## Grounding and coordination

- Re-read the phase 1 source identities, coverage, exact selectors, secret boundary and protocol clients.
- Read current `src/core/authority/index.ts`, router/outbox lifecycle, authenticated API handling and routines approval tests.
- Coordinate with Super-agent plan 07's stable delivery identity, causal reply routing and channel-owned transport ports. Do not independently modify `ChannelDelivery` on a competing branch.
- Read public pi-durable task/memo/submission APIs before choosing background task shapes. Do not query its private database tables.

The GitHub plan's marker reconciliation is useful precedent, but SMTP has different guarantees. A mailbox search for a Message-ID is not a provider idempotency key or proof of nondelivery.

## Alternatives and synthesis

| Shape                                                           | Interface consequences                                                                  | Decision                                      |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------- |
| Let a worker call SMTP/DAV after a conversational “yes”         | Every worker must interpret approval, source freshness and uncertain retries            | Reject.                                       |
| Treat approval as permission to finish a vaguely specified task | Hides execution details by allowing scope/body/recipient drift                          | Reject for this phase; delegation is phase 3. |
| Frozen typed intent + authenticated approval + checked executor | Small propose/approve/inspect surface hides revisions, disclosure, retries and receipts | Choose.                                       |

Keep proposal creation in the iCloud extension and human-facing conversation in the router. Execution is a native checked operation, not a shell command or arbitrary network tool.

## Domain sketch

```ts
type EmailReply = {
  kind: "email-reply";
  connection: ConnectionId;
  thread: ResourceRef;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references: string[];
};
type CalendarChange = {
  kind: "calendar-create" | "calendar-update" | "calendar-delete";
  connection: ConnectionId;
  calendar: ResourceRef;
  event?: ResourceRef;
  expectedETag?: string;
  // Canonical standalone event or deletion target; no arbitrary iCalendar input.
  payload: StandaloneEvent | null;
};
type ActionProposal = {
  id: string;
  revision: number;
  payload: EmailReply | CalendarChange;
  payloadHash: string;
  evidence: EvidenceRef[];
  coverage: Coverage;
  createdAt: number;
  expiresAt: number;
};
type Outcome =
  | { state: "confirmed"; externalRef: string; confirmedAt: number }
  | { state: "failed"; category: string }
  | { state: "uncertain"; explanation: string };
```

`StandaloneEvent` must encode absolute start/end plus source timezone, all-day date semantics, title/description and private destination. No attendees, recurrence or notification flags in the initial capability. Calendar create/update/delete should become a discriminated union in the implementation so impossible combinations (delete with new event payload, update without ETag) cannot compile/validate.

Approval records bind proposal ID, revision, canonical payload hash, approving owner identity, expiry and decision time. Use one canonical serialization/hash definition. Attachments are out of the first sending slice; later attachment support must freeze exact content hashes and include them in approval.

Separate proposal states (`pending`, `approved`, `rejected`, `superseded`, `expired`) from execution states (`not-started`, `executing`, terminal outcome). Approval is not proof an effect happened. An uncertain effect is not an ordinary retriable failure.

## Surface and authority

Proposed assistant tools:

```text
icloud_propose_reply(threadRef, draft)
icloud_propose_calendar_change(change)
icloud_action_status(actionId)
```

Proposal tools mutate local semantic state, so they are **not** in `readOnlyTools`: the existing router wrapper requires owner basis. Status is read-only. No model-facing approve/send/PUT tool. If the owner confirms in chat, a deterministic authenticated confirmation flow must resolve the exact action revision; model interpretation alone cannot turn an arbitrary “yes” or an email quote into approval. Initial implementation may use only the owner API/UI confirmation surface.

Proposed owner API operations, final spelling consistent with existing conventions:

```text
GET  /v1/icloud/actions?status=pending&cursor=...
GET  /v1/icloud/actions/:id
POST /v1/icloud/actions/:id/approve { revision, payloadHash }
POST /v1/icloud/actions/:id/reject  { revision }
```

Add explicit editing through a new proposal revision, never mutate approved payload in place. Authenticated owner intent may create drafts, but cannot approve itself through a model tool. Repeated approve converges on one execution intent; stale approval returns a typed conflict. Token-authenticated API responses/approval UI must show the actual payload, not just the model's summary.

## Ownership and durable execution

- `src/extensions/icloud/actions.ts` owns action/proposal/approval/receipt tables in `kaeno.sqlite`, with immutable approved payloads and stable operation IDs.
- SQL is authoritative for those feature records; native durable tasks carry only operation IDs and execute reconciliation. No plaintext credential or duplicate mutable approval copy in task payloads.
- A periodic/restart dispatcher finds approved unbound actions and ensures one native task per action through a durable registry keyed by operation ID. Creation of that registry/task is one durable transaction. Replaying the SQL-to-durable handoff reuses it; it does not require a cross-SQLite transaction.
- Task rereads current authoritative action state before effects. It must not rely on a stale task memo that bypasses approval/revocation.
- Router owns external conversation content/destination. A channel-owned email delivery port, implemented by the extension and injected by host, references an **already-authorized action ID** rather than generating an unapproved message from arbitrary outbox text.
- Outbox retries inspect that action's receipt. They never reconstruct/re-send SMTP independently. Conversely the feature executor does not send a second “helpful” reply outside the router's admitted action.

Before integration, agree this semantic-action reference with plan 07's delivery owner. SMTP execution has one owner even if durable delivery and feature action states both need receipts. Phase 2 can initially execute owner-approved API actions and return status without making inbound email an owner-command channel.

## Email semantics and disclosure

- Sender must be a configured/verified allowed iCloud address or alias; never arbitrary `From`. Validate alias send behavior live. External sender headers cannot change that allowlist.
- Parse addresses with a real library, reject CRLF/header injection and show display names **and addresses**. Reply-To is useful input, not permission to add unexpected recipients. Display and approve every To/Cc/Bcc, including changes from original participants.
- Thread using valid In-Reply-To/References and stable account-local source identity; subject alone is insufficient. Preserve body exactly as approved after canonical MIME encoding. Freeze a valid unique outgoing Message-ID per operation.
- Availability details disclose only what the owner approved. Prefer “I am available Tuesday at 14:00” over exposing medical/private event titles or unrelated correspondents.
- New inbound mail between draft and approval/execution may invalidate the proposal. Recheck thread head and dependent calendar coverage. If semantically relevant inputs changed, supersede rather than silently rebasing.
- Initial drafts live only in Kaeno. Saving to iCloud Drafts is an IMAP write and a separately approved future effect; never smuggle APPEND into phase 1 reads.

## SMTP outcome and retry rules

Use mandatory verified TLS and authenticated submission. Re-resolve enabled connection and secret at execution. Do not disable certificate checks or fall back to plaintext after STARTTLS failure.

1. Before network I/O, persist immutable operation identity and execution-attempt state.
2. Protocol failures provably before message submission may retry under bounded policy. Record protocol phase, without sensitive payload logging.
3. A positive final SMTP acceptance means **accepted by the server**, not delivered/read by every recipient. Store that precise result. A later bounce is separate evidence.
4. Timeout/disconnect after submission may mean acceptance occurred. Mark uncertain; do not automatically resend merely because there is no final acknowledgement.
5. Querying Sent for the stable Message-ID can corroborate account state when supported, but absence does not prove nondelivery. Do not automatically APPEND a second Sent copy: first verify live iCloud submission/Sent behavior and define a separate deduplicated archival step if required.
6. Host crash with executing SMTP intent and no durable terminal receipt defaults to uncertain unless recorded protocol evidence proves safe retry. An execution lease expiring does not prove the previous sender is no longer sending.

Stop duplicate SMTP attempts at the native executor. A stale lease/second host must not start a parallel uncertain operation. V1 may require a single active connector executor; document and enforce it rather than implying distributed exactly-once sends.

## Calendar effects

Use a validated discovered target calendar with owner-approved scope/privileges. Initial create uses a deterministic operation-derived resource URL and UID, with `If-None-Match: *`; update/delete use current ETag via `If-Match`. Never accept arbitrary destination URLs or raw VCALENDAR from a model.

- Re-read calendar coverage/conflicts and the target source version just before admission to network execution. A changed event or new conflict makes the proposal stale.
- Calendar APIs do not provide a transaction over “all calendars remain free” and the write. Document the remaining check/write race; verify after write and report a newly discovered conflict without silently deleting/moving the event.
- Response loss after PUT: GET the exact deterministic resource and compare UID/canonical approved content. Do not allocate a new resource automatically. ETag returned after write becomes receipt/source evidence.
- Response loss after DELETE: reconcile target absence with the admitted version/intent. A different event/recreated resource cannot be deleted by an old action.
- No automatic fallback from a private calendar to a shared calendar. Membership/privilege changes invalidate pending authority.
- Event changes with attendees may cause server scheduling side effects. Reject those in the initial implementation rather than assuming a “no send” flag prevents notifications.

Meeting invitation support requires a separate tested extension of this phase: discover iCloud CalDAV scheduling behavior/privileges, organizer identity, notifications, occurrence semantics and response-loss reconciliation. Explicitly preview attendee and notification effects. Do not invent invitation support from basic VEVENT CRUD.

## Approval freshness, cancellation and revocation

Approval has a bounded validity window appropriate to the action and referenced source versions. Expiry does not silently renew. Disabling a connection, narrowing its scope or rejecting an unstarted action blocks execution immediately at its authority owner.

Cancellation before external submission can converge to no effect. Cancellation after submission is a request to reconcile, not proof of recall/undo. A sent email cannot be retracted by deleting its local intent. Deleting a calendar event to undo an accidental write is another external action requiring explicit authorization.

Task/process restart, owner approval racing a new revision, repeated API requests and scope revocation must all preserve one immutable intent. Do not erase receipts merely because the source message later moved or was deleted.

## Implementation sequence

1. Add SQL proposal/approval/state schema, canonical hashing, version conflicts and owner API port. No provider writes yet.
2. Add local reply/private-calendar proposal tools and exact previews. Keep mutations outside read-only exemptions.
3. Add checked dispatcher/task integration and read-only receipt inspection. Prove restart/idempotent admission using fake effects.
4. Implement SMTP and standalone calendar executors separately with explicit uncertain outcomes. Enable capabilities individually, not through whole-extension role selectors.
5. Integrate router/outbox causal delivery with the plan 07 owner. Ensure only one system is allowed to submit each message.
6. Add operator reconciliation UX for uncertain outcomes and immutable audit receipts. Write setup/approval/disclosure documentation.
7. Opt-in live staging on explicitly disposable mail/calendar targets. Broader scheduling/invitations remain disabled until separately verified.

## Verification and acceptance

- Model/source content cannot approve, alter recipient after approval, change calendar, extend expiry or select an unapproved connection. “Yes” in quoted email does nothing.
- Proposal edit/source change invalidates old approvals; stale calendar coverage and ETags block writes. Duplicate approve starts one operation.
- Crash/reopen across SQL intent, durable task admission, effect execution and receipt persistence produces confirmed/failed/uncertain honestly, never blind resends.
- SMTP acceptance followed by response loss cannot produce an automatic second send. Header injection, unexpected Bcc/Reply-To, alias misuse and malformed addresses fail before I/O.
- Calendar response-loss reconciliation finds the same deterministic resource. Concurrent edits produce conflicts; read-only/shared/invitation/recurring targets are rejected in the initial slice.
- A private availability response does not leak event titles, third-party email content or hidden recipients.
- Disconnect/revoke/owner cancellation races produce accurate status and no new unapproved retries.
- Run `npm run verify`; explicit live send to an owner-controlled recipient and private event create/update/delete with full opt-in authorization. Confirm actual iCloud thread/Sent and conditional-write behavior, not just mock-server behavior.

Done means an approved exact action can execute and recover safely, with observable uncertainty. A send button backed by a generic SMTP tool is not done.
