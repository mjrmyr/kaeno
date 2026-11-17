# Ticket-owned GitHub publications

This replaces the resume/adoption proposal in #81 with the implemented ownership
model. There is no new resume or adoption tool. Deployment is outside this change.

## Usage

Within a ticket, `github_checkout({repository})` continues its single open
publication in a fresh worker. The returned path belongs only to that worker.
With multiple open PRs in that repository, select one using
`github_checkout({repository, pullRequest})`, or explicitly start another using
`github_checkout({repository, newPublication: true})`. Selection is restricted to
the authoritative owning ticket; there is no model-selected ticket identifier.
A worker still has only one checkout per repository. A different publication
requires fresh work rather than overwriting existing files.

Closed or merged PRs are not continuation candidates: after #75 merges, the next
fresh worker can publish #76, while retaining #75's historical record. Parallel
open PRs remain separate publications instead of overwriting one repository slot.
Ordinary standalone, non-ticket work retains its conversation-local behavior;
cross-ticket transfer is not part of this interface.

## Ownership and safety

- A session document family keyed by ticket stores multiple publication records:
  repository, branch, base, last confirmed published head, and PR number.
- Core resolves ticket ownership through saved WORK ancestry, including children
  without a direct ticket reference. Successful child publication follows the PR
  for that same owning ticket in the completion transaction.
- Checkout files, accepted published head, fetched head, pinned pending snapshot,
  and comment retry intent stay conversation-local. A shared confirmed head never
  reparents another worker's stale files or advances its accepted head.
- A stale worker must fetch and integrate before publishing. Fetch preserves files
  and HEAD; integration is checked before publishing. Ordinary Git remote-head
  checks still reject external races without force-pushing. Shared metadata is
  updated atomically and cannot silently overwrite a newer confirmed publication.
- Response-loss retries retain their original snapshot, expected head, title, and
  body. An explicit fetch supersedes pending publication intent; subsequent edits
  require a new snapshot. GitHub PR lookup reconciles creation retries.
- Every call still checks the calling worker's assigned installation and obtains
  repository-scoped authorization. Sharing metadata never grants permissions.

## Scope and verification

The Kubernetes ticket-workspace persistence introduced by #78 remains unchanged.
Persistence of a root environment and publication ownership are different concerns:
a fresh child or later worker still needs its own accepted-head and file state.

`ticket-ownership.test.ts` covers direct and nested/ended WORK ownership,
standalone work, cycles, and child auto-follow resolution.
`github-publications.test.ts` uses real durable conversation documents, isolated
worker environments, and real Git repositories to cover child continuation,
stale-worker fetch/integration, parallel PR selection, closed-PR succession,
cross-ticket rejection, authorization, pinned response-loss intent, and concurrent ordinary pushes.
The existing real-Git integration tests continue to cover dirty files, external
push races, interrupted imports, response loss, and ticket auto-follow. These use
mocked GitHub HTTP APIs; they do not establish live deployment compatibility.

## Owner-mentioned PR adoption

### Problem and usage

An owner request on an existing PR used to create or steer a ticket without
registering that PR as its publication. The ticket could read the PR but could not
check it out for continuation. After a signed owner `@bot` mention reaches one
ticket, `github_checkout({repository})` now continues that unclaimed PR;
`github_checkout({repository, pullRequest})` selects it explicitly. A plain issue
mention, an outsider mention, and unaddressed owner activity do not adopt PRs.

### Shape

The channel records immutable, verified PR-mention intent by trigger key. The
channel's `onTriggerRouted(tx, tickets, trigger)` hook joins that intent to the
actual recipient and uses the host-supplied publication adoption capability. The
claim and thread follow commit with routing, before work can execute. The public
surface hides claim persistence and GitHub hydration; callers only supply the
existing GitHub configuration. Core knows nothing about GitHub PRs.

The publication extension owns a session-wide PR-to-ticket claim index and a
branch-to-ticket index. Repeated same-ticket claims converge, foreign claims stay
unchanged, and startup backfills publications predating the index, including ended
tickets. **Make operations idempotent** puts ownership in transactional documents,
not worker memory. **Boundary discipline** keeps signed identity/PR classification
in the channel, GitHub branch/head checks in the extension, and authorization in
the existing installation-bound tool boundary.

Checkout hydrates an adopted PR's branch, base and head only after checking its
GitHub identity, open state and same-repository head/base. Publication keeps the
existing expected-head and non-force-push safeguards and checks the expected PR
number before updating a branch or reconciling a PR.

### Synthesis decision and alternatives

The routing-time claim is the base; lazy checkout-time hydration keeps network I/O
out of routing transactions. An origin-only lazy adoption design was rejected:
it misses requests attached to existing tickets and leaves ownership/subscriptions
unresolved until a worker checks out. Arbitrary adoption through `pullRequest` was
also rejected: it would make model-selected tool arguments confer ownership and
would lose the connection to the verified owner request. A per-recipient hook was
rejected in favor of the complete recipient set, so broadcast delivery cannot
choose a publication owner by iteration order.

### Tradeoffs and verification

- We accept a small generic transactional channel hook in exchange for atomic
  resource attachment across accept, attach, pass-through and owner-basis routing.
- We accept deferred branch validation in exchange for network-free routing:
  unsupported fork/deleted-head PRs are claimed but cannot be checked out. Use
  `newPublication: true` for separate work; claims never grant repository access.
- We accept no automatic new claim on a multi-ticket broadcast in exchange for
  avoiding arbitrary ownership. Existing claims are unaffected.
- Existing historical events do not gain mention intent retroactively. This
  applies to newly admitted mentions after deployment, not old trigger text.

Real-Git adoption tests cover same-PR publishing, descendant workers, duplicate
mentions, cross-ticket refusal, closed/fork PRs and PR-identity changes. Channel
tests cover routing attachment, pass-through, owner-basis routing, broadcast
ambiguity, and rollback. The full suite still uses mocked GitHub HTTP APIs;
deployment and live GitHub verification remain separate.
