# Owner-approved proactive admission

Standing rules let a verified environmental observation start bounded work without
pretending it was an owner message. A newly approved revision is **observe-only**.
Only the authenticated owner API changes its mode to `auto`; the assistant can
propose a change, not approve it or enable it. Rules have immutable revisions and
compare-and-set control versions. Stale owner decisions return HTTP 409.

## Host and tool boundary

The CLI enables the automatic capability only with native GitHub conversation
configuration **and** a configured execution environment. Other installations and
embeddings remain observe-only unless they explicitly supply
`OpenKaenoOptions.proactive: { tools }`. This is a trusted embedding contract,
not a model argument. Installed native extensions must declare their owned
`proactiveTools`, whose effects enforce current task authority; an unguarded or
unavailable name rejects configuration. The CLI intersects those declarations
with the approved worker's default tools, plus narrow core orchestration. It does
not inherit arbitrary MCP tools, owner memory, history search, native browser
capabilities, discovery tools, legacy worker comments, or arbitrary thread-follow
permission. Sandbox coding and managed-command tools are supported; GitHub tools
check numeric repository scope and live publication permission before credentials
are used.

The exact tool profile is frozen in each mandate. Root and child plans can only
narrow it. The mandatory application guard rechecks rule mode, revision,
revocation and absolute deadline at launch, wake, inference and supervision;
optional embedding authorization can veto or shorten, never replace it. Managed
command deadlines are also capped by the mandate and authorization is rechecked
before pending command starts. Existing records lacking the new frozen profile
or destination fail closed. Rule replacement, pause and expiry do not become a
new owner instruction. Sandbox/platform limits and WORK's child/concurrency limits
still apply.

## Owner API

All routes require `Authorization: Bearer $KAENO_TOKEN`. The supervision token
cannot use these routes.

| Route                                   | Meaning                                              |
| --------------------------------------- | ---------------------------------------------------- |
| `GET /v1/policies`                      | Current policies and the installed execution profile |
| `GET /v1/policies/changes`              | Proposed/decided immutable changes                   |
| `GET /v1/policies/decisions`            | Recorded candidate judgments                         |
| `POST /v1/policies/changes`             | Propose `{id,rule,expectedRevision,input}`           |
| `POST /v1/policies/changes/:id/approve` | Apply that exact proposal in observe mode            |
| `POST /v1/policies/changes/:id/reject`  | Reject that proposal                                 |
| `POST /v1/policies/:rule/mode`          | CAS `{expectedRevision,mode:"off"                    | "observe" | "auto"}` |

List responses are `{items,total,nextOffset?,execution}` with `offset>=0` and
`limit=1..10` (default 5). These are current-state offset pages, not historical
snapshots; restart a traversal after concurrent edits. Approval's expected
revision is the **rule revision**, whereas mode changes compare the policy's
**control version**. Replayed identical proposal/approval IDs converge. Reusing a
proposal ID for a different body is rejected. Replaying a mode mutation with an
old expected version returns 409; it does not replay an old transition.

The single strict rule schema is exported by the application facade and used by
the API and admission owner. Example `input`:

```json
{
  "scope": {
    "sources": ["github"],
    "kinds": ["issue_comment.created"],
    "resources": [{ "namespace": "github.repository", "id": "123456" }],
    "allowNone": true
  },
  "instructions": "Investigate reproducible bugs in this repository in the sandbox; propose a fix, never merge.",
  "agent": "kaeno:worker",
  "effects": { "publishProposal": true, "notify": "silent-unless-useful" },
  "budget": {
    "maxConcurrent": 1,
    "maxRunsPerHour": 2,
    "maxRuntimeMs": 600000,
    "maxEventAgeMs": 300000
  }
}
```

`allowNone` is an explicit owner decision to consider non-owner observations.
Numeric resources, kind, occurrence time and semantic event identity come from
the authenticated adapter, never issue prose, repository-name guesses or model
arguments. Missing/stale/future/contradictory facts fail closed. The source gate
is `candidate` for native GitHub observations; verified addressed owner messages
remain explicit owner requests. With no matching approved rule, observations are
recorded and filtered without inference. Observe mode records `would_accept` but
creates no ticket, reservation, sandbox or acknowledgment.

## Admission, continuation and notification

Acceptance atomically records the decision, stable semantic work key, ticket,
mandate and queued budget reservation. Concurrent/redelivered events cannot mint
a second task for the same rule revision, event identity and numeric resources.
Queued/idle tickets count toward concurrency; admissions in the rolling hour
count toward rate limits. Children inherit the same scope/deadline and do not
mint new independent grants. Original threads are followed; non-owner continuation
requires verified facts within the frozen resource set. `none` input requires the
rule's explicit opt-in. Owner steering remains data for the existing task and
cannot widen its native effect grant.

There is no guessed owner fallback channel. Auto admission requires a trusted
source destination (`candidateRoute`, ordinary source route, or an existing
source-thread route), frozen in the mandate. Candidate destinations are not
ordinary reply permission. Without one the decision is `unavailable`, not a
silent auto task. Useful final results, questions and blockers may be delivered;
progress/quiet/drop reports do not authorize chatter. A stable per-report send
key suppresses repeated router sends. Outbox retries recheck live authority and
the exact destination; a revoked queued send is recorded failed, not delivered.
Explicit responses owed to an actual owner request retain their separate owner
authority. External sends already in flight cannot be transactionally undone.

Tests cover SQLite rollback/reopen, concurrent deduplication and budgets,
observe/auto separation, API authentication/CAS, non-widening root/child profiles,
active inference deadlines, native GitHub resource/publication guards, continuation
scope and notification revocation. These are local deterministic tests, not a
claim of live model triage accuracy or production sandbox isolation. Staging
must exercise a real signed non-owner event, observe→auto owner control, one
proposal, result routing, pause during execution and replay after restart before
rollout. No deployment or production permission change is performed by this PR.
