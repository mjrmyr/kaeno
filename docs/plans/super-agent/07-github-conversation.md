# Assessment 7 — GitHub-native conversation with one external voice

Status: locally implemented with explicit staged/deferred boundaries below; not deployed or live-validated. Assessment baseline: `d4043e8`. Read [README.md](README.md). **This is not only a GitHub extension update:** event ingestion/identity, core causal reply routing, channel delivery and host composition all participate.

## Outcome and updated baseline

Target: the owner can begin a task in IM, change direction in its GitHub review, receive a reply in the exact GitHub discussion, and return to IM without managing sessions. A direct request in an authorized GitHub issue/PR can start work there. Code execution remains in workers; human-facing conversation goes through router/outbox.

Already implemented since the original assessment:

- `github_publish` auto-follows the PR for the root/child's owning ticket.
- Ticket-owned publication records allow fresh workers to continue the same PR safely.
- Worker `github_comment` posts a PR-level issue comment, with saved intent and a marker for response-loss reconciliation.
- PRs publish ready for review. Closing a linked Thread ends following tickets.

Do not reimplement these. The remaining gaps are verified owner identity, structured/full incoming context, destination-aware router replies, issue support, inline review replies, and coherent ownership of communication. The existing direct worker comment tool is useful transport precedent but conflicts with the two-level “workers report, router speaks” design.

## Grounding

Read:

- `src/channels/webhooks/{github,webhooks,configuration}.ts`: currently extracts prose/excerpts, login-based actors, Thread keys and close flags. `WebhookEvent` has no reply destination; verified events become `system` or `none`.
- `src/extensions/github/{extension,client,access,configuration}.ts`: `github_comment`, pending comment intents, `client.comment`, publication and installation bindings.
- `src/core/{router,outbox}/`: `TriggerDraft.route`, `ThreadRecord.route`, `TicketRecord.replyThread`, `Engine.reply`, report handling and delivery retry identities.
- `src/core/application/kaeno.ts`: `ChannelDelivery.send` and host-installed channels. Current send has no explicit delivery operation ID argument, which must change for reliable outbound reconciliation.
- `src/host/main.ts`, `src/host/composition/`, `scripts/check-architecture.ts`: channels must not import extensions; host connects them via ports.
- `test/integration/{webhooks,routing,github-fetch,github-publications,channels,tool-authority}.test.ts` and GitHub client tests.
- `docs/github.md`, `docs/github-pr-continuation-proposal.md`, `docs/routing.md`.

Upstream source for comparison: prototype `src/sources/github-channel.ts`, `github-read.ts`, `admission-context.ts` and `docs/002-authorization.md`. Do not copy its team authorization defaults into this owner-scoped host.

## Usage first

1. In IM: “Implement Plan A.” Worker publishes PR #75; publication auto-follow already works.
2. Owner posts an inline GitHub review comment: “Use Plan B here instead.” Signed payload identifies the same verified owner. Trigger contains full text, code location and exact discussion destination. It passes to the existing ticket as owner input.
3. Worker implements B and reports a conclusion with a causal Trigger reference. Router replies in that review discussion; it does not repeat the whole terminal transcript or post a duplicate IM result by default.
4. In IM: “Did you incorporate my review?” Router recalls/searches the same ticket and its GitHub input/result.
5. Owner mentions the bot in a new issue on an installed repository. Router creates a new ticket, acknowledges in that issue, then posts its result there.

A CI failure may wake an existing ticket as system data; it is not an owner message. A random commenter quoting the owner's name or pasting a signed-looking identifier cannot authorize work.

## Alternatives and synthesis

| Shape                                                                                      | What callers must coordinate                                                             | Decision                           |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------- |
| Keep adding worker posting tools                                                           | Every worker decides when/where to speak; router duplicates or misses conversation state | Reject as the target architecture. |
| Put GitHub HTTP calls in Engine                                                            | Core must know installation tokens, issue/review API shapes and platform policy          | Reject; violates boundaries.       |
| Channel-owned conversation semantics, extension-owned authenticated transport, host wiring | Callers supply a validated reply target; delivery hides auth/reconciliation              | Choose.                            |

Reuse the existing GitHub client's credential and retry logic, but give the outbox a stable operation identity. No separate bot/session per PR and no second outbox for comments.

## Domain and adapter contracts

```ts
type GitHubTarget =
  | { kind: "issue-comment"; repositoryId: number; issue: number }
  | {
      kind: "review-reply";
      repositoryId: number;
      pullRequest: number;
      rootCommentId: number;
    };
type GitHubContextRef = {
  repositoryId: number;
  installationId: number;
  object: "issue" | "pull-request" | "review-comment" | "review";
  number: number;
  commentId?: number;
  reviewId?: number;
};
interface GitHubConversationTransport {
  read(ref: GitHubContextRef, cursor?: string): Promise<ContextPage>;
  send(request: {
    operationId: string;
    target: GitHubTarget;
    text: string;
  }): Promise<{ externalId: string; url: string }>;
}
```

These are proposed channel-owned contracts in `src/channels/github/ports.ts`; the host injects the extension's implementation. The channel imports only its own types/core, never `src/extensions/github`. Configuration schemas for identity/scope remain at host/channel boundaries. GitHub extension owns App credentials, API clients, installation authorization and safe HTTP handling.

Core remains platform-neutral:

- Retain generic `ChannelRoute` with an opaque, validated channel-specific address, or add a generic destination record keyed by a durable ID. Do not add GitHub fields to Engine.
- Pass a stable outbox delivery ID/idempotency key through `ChannelDelivery.send` to transport. Use the admitted delivery task identity or stable `(thread, requestId)` key; not text hash, timestamp or router tool retry ID. Update Telegram and other adapters mechanically.
- Add optional structured provenance/context references to Triggers, coordinating `EventFacts` from plan 03. Known resource identity is adapter-verified; prose is untrusted.
- Reports may carry `respondingTo: triggerId` (or equivalent core-owned causal reference). Engine verifies that the Trigger reached this ticket and has an authorized reply route. A worker cannot name an arbitrary GitHub URL or repository to redirect a reply.
- Store latest relevant **human input destination** per ticket/causal input, not one mutable global “current channel.” Keep the origin route as fallback. System CI messages do not silently change the human reply destination.

The interface is deliberately deep: a send call covers authorization, typed endpoint selection, marker reconciliation, delivery receipt and error classification. Core does not coordinate several low-level GitHub API calls to post one reply.

## Incoming identity and addressing

Extend the signed GitHub decoder to retain numeric user ID/type, repository ID, installation ID, event/action/object IDs, author identity, timestamp and discussion reply information. Check them against the configured App installation/source. Current string logins are display values, not stable identity.

Add an owner-controlled GitHub identity mapping: numeric account ID plus optional expected login for diagnostics. Numeric identity derives from the signed payload/API, not a body claim. Generic webhooks remain `system`/`none`; they cannot set themselves to `owner` by copying these fields.

Owner identity and request admission are different:

- Direct mention of the bot by verified owner on an allowed repository/surface is an explicit request.
- Owner follow-up on a ticket's subscribed Thread is owner steering even without mention, subject to ticket scope/handback.
- Owner opening an unrelated PR is not automatically a request. Treat activity lacking direct address/subscribed ownership as an observation; do not route every owner activity as an explicit command.
- Trusted automation stays `system`. Outsider requests stay unprivileged; plan 03 may assess explicitly approved observations, without turning those authors into owners.

Keep self-event filtering, but identify self through verified bot/account identity. Handle edited comments deliberately: v1 can ingest a newer edit as a distinct revision of an existing event, with causal link and dedup key. Never replay old edits over a newer owner instruction due to delivery order; use resource revision/timestamps as evidence and reconcile current source state. Deletions do not erase already-authorized external effects; mark the source revision unavailable/deleted.

## Context and reply destinations

Stop destroying the body at `excerpt(4000)` before durable storage. Store full validated body or a durable source reference with guaranteed authenticated retrieval. Inline bounded context and a continuation pointer; do not promise Spill for text already discarded.

Initial context should include parent/root discussion, nearby comments, review state, code path/line, commit SHA and bounded diff context when available. Recall/read tools paginate fuller context through the injected read capability; do not give the router a shell or generic arbitrary GitHub API tool. Render repo text/comments as untrusted data.

Destination behavior:

- Ordinary PR or issue conversation: GitHub issue-comment endpoint. GitHub does not provide native nested replies for ordinary issue comments; quote/link the target when useful rather than inventing a threaded reply.
- Inline review comment: reply to the verified root review comment through the PR review-reply endpoint. Resolve `in_reply_to_id` correctly; do not post a top-level PR comment in its place.
- Review summary without a replyable inline comment: use the PR conversation with a link to the review.
- Missing/deleted review destination: typed permanent delivery failure, then a clearly labeled configured fallback to the PR conversation or owner channel. Do not silently broaden visibility.

Shared Thread identity can remain `github:<owner>/<repo>#<number>` initially for continuity; canonical authority/resource keys use repository ID so renames cannot retarget permissions. Store alias mappings or migrate Thread references atomically when a rename is observed. A new unrelated repository reusing an old name must not inherit subscriptions/authority.

## Router output and migrating worker comments

The router owns acknowledgements, questions and results. Workers can supply a suggested reply and causal Trigger in a structured report; router edits/relays it. Distinguish execution artifacts (creating/updating a PR) from conversation messages: PR publishing stays a worker tool under native effect authorization.

Migrate `github_comment` direct worker posting out of the worker surface. Reuse its transport internally for channel delivery. Before removal, inventory saved WORK plans and pending comment intents. Drain old active work with the old release, reconcile unresolved comments, then upgrade tool selection and saved definitions through the repository's explicit recovery-compatibility process. Do not make a new release silently fail midway through a saved pending comment or preserve two permanent posting paths.

No default double-post to IM and GitHub. A reply follows its causal human destination; cross-channel notifications are separate owner-configured subscriptions. A direct owner status query in IM gets an IM answer, not a GitHub comment. Speculative/silent work honors plan 03's communication policy; progress reports stay internal. Ensure a worker question can receive the owner's answer on GitHub and wake the same ticket.

## Send idempotency and races

- Admit send intent with immutable body/target and stable operation ID before network I/O. A replay finishes that intent, not an edited body under the same key.
- Reconcile by marker and **verified bot author**, target and operation ID. The existing client matches marker text; strengthen this so a stranger pasting a marker cannot spoof successful delivery.
- Serialize attempts for the same operation. GitHub comment creation lacks a transactional idempotency key; pagination/author checks reduce duplicates after response loss but do not prove exactly-once under concurrent independent senders. Use one durable outbox sender and document residual uncertainty.
- Revalidate installation/repository access at send time. Never authorize a request from an arbitrary URL. Token stays host-only; errors exclude credentials/raw sensitive API bodies.
- Classify rate limits/transient failure versus permanent not-found/forbidden. Respect retry-after; preserve a visible failed receipt rather than pretending all sends arrived.
- Inbound echo of own comments does not wake tickets. Send receipts enter internal conversation state through the outbox, not through pretending self-webhooks are owner messages.
- A close/merge currently ends tickets following that Thread. Do not revive a stopped ticket when a late comment or completion arrives; new work needs fresh owner admission or an explicitly approved rule. Recheck status before sending stale acknowledgements, without deleting valid historical receipts.

## Implementation sequence

1. Add channel-owned ports and host wiring for existing authenticated client read/send operations. Change generic delivery to carry stable operation identity.
2. Extend inbound schema/context and numeric identity mapping; add route production without changing outsider/system permissions.
3. Add issue/PR top-level and inline-review delivery with typed errors and reconciliation. Initially exercise through authenticated owner API/test harness.
4. Add causal report/reply routing and human destination fallback; preserve one router and existing subscriptions.
5. Add direct GitHub owner request admission/addressing; coordinate event metadata and proactive rules with plan 03.
6. Drain/reconcile old worker comment intents, remove direct posting from worker defaults, update docs/profiles and recovery gates. Do not automatically deploy permission changes.

GitHub issue read/write may require extra App permissions beyond current PR permissions. Produce an explicit permissions/subscribed-events checklist for the owner to approve; never auto-grant it.

## Verification and acceptance

- Verify signed numeric owner identity; reject wrong installation, spoofed login/body and generic-source owner escalation. Owner activity without address is not automatically a new task.
- Real durable flow: IM task → PR auto-follow → owner review steering → same worker conversation → router reply in exact review discussion → later IM recall. Assert one outbound message and no worker posting.
- New issue request creates one ticket and replies to that issue. Missing issue permission fails usefully without broadening tokens.
- Full body beyond 4,000 characters is recallable. Nearby review context and source revision remain cited.
- Root/nested review replies target the correct root comment. Deleted comment fallback is explicit and visibility-safe.
- Lost response after actual comment creation, host reopen and repeat delivery reconcile the same comment. Spoofed markers from other users do not count.
- Self-echo, duplicate webhook, reordered edit, repository rename/reuse, revoked access, rate limit and closed-PR races are covered.
- Run `npm run verify` and a separately authorized staging exercise using a disposable GitHub App installation, issue and inline PR review. Mocked HTTP proves logic, not live GitHub thread semantics.

## Tradeoffs and open questions

We accept coordinated channel/core/extension edits for one consistent reply system. We accept an explicit drain for the direct worker-comment transition rather than maintaining two permanent communication authorities. Multi-member delegation is out of scope: v1 recognizes the existing owner, with other participants as context or rule-authorized observations. Whether to notify IM for GitHub questions defaults off unless configured; product policy must not be inferred from whichever channel was last active.

## Implementation checkpoint and explicit boundaries

The opt-in host composition now connects the signed GitHub channel to the
extension-owned App transport without importing GitHub into generic composition
consumers. Numeric sender/content-author, installation and repository identity
are validated before owner admission. Created issue/PR comments and submitted
reviews retain complete text and available path/line/commit/diff context; signed
resource facts use `github.repository` with `String(repositoryId)`. Owner mentions
admit new work; subscribed human steering reaches the existing ticket. Unrelated
owner activity remains observational.

Router ticket replies retain the latest verified human Trigger's immutable exact
destination, not the shared Thread's mutable route cache. Explicit answer reports
may select an owner Trigger already forwarded to the ticket. System events cannot
change this destination. Initial dedicated ticket threads retain their existing
origin behavior until subsequent human steering. The outbox supplies stable
operation identities to immutable channel send intents; retries reconcile the
numeric bot author, body, marker and discussion root, never blindly POST again.

All credential-backed worker GitHub operations consult live ticket/ancestor
standing-rule authority. Inactive, expired, revoked or out-of-resource mandates
fail closed. Publication additionally requires `effects.publishProposal`, checked
again before push and PR creation. Unscoped installation discovery and legacy
worker comment posting are unavailable to standing-rule work. Ordinary owner work
continues to require the existing installation binding. Conversation mode removes
the direct worker-comment tool and refuses unresolved saved comment intents;
legacy deployments must drain first as documented in `docs/github.md`.

Verification includes signed issue admission → ticket → unmentioned inline owner
steering → exact router/outbox review reply, system destination isolation, causal
answer override after a later issue input, full-body recall, SQLite intent reopen,
mock-HTTP response-loss reconciliation, bot-marker spoof rejection, numeric rename
resolution, alias reuse rejection and access revocation. No real comments or live
permission changes were made.

Explicit limitations (not silently implemented):

- Comment **edits and deletions are ignored** in v1, not treated as new commands.
  This avoids reordered edits superseding newer instructions. Already-authorized
  effects are not undone. Revision-aware hydration/deletion tombstones remain a
  follow-up before edits can be enabled.
- Nearby discussion/review pagination and authenticated context hydration are not
  implemented; retained full webhook context is recallable, but no claim is made
  that omitted remote conversation history is available.
- Missing/deleted destinations fail visibly without automatic fallback or broader
  visibility. HTTP failures are sanitized and visible; per-status retry-after
  scheduling/typed permanent-failure fallback is not implemented.
- Alias continuity starts at the channel's first verified event, not a speculative
  migration of older subscriptions. Name reuse fails closed for explicit migration.
- One durable sender is required. Uncertain sends without a verified receipt need
  manual reconciliation, even if the crash preceded POST; there is no exactly-once
  promise and no independent concurrent-host guarantee.
- Permissions/subscribed events and disposable live-installation staging require
  separate owner approval. Local tests do not establish live GitHub compatibility.
