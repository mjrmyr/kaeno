# Personal continuity

An always-on agent has to remember who it works for and keep what it was working on. Kaeno splits this into two parts:

| Part                     | Means                                                          | Status            |
| ------------------------ | -------------------------------------------------------------- | ----------------- |
| Owner memory             | Preferences and facts, held by the router for every channel    | **Phase 1 (now)** |
| Persistent working state | Files, checkouts and browser logins that outlive a single WORK | Phase 2 proposal  |

Ownership (goals, commitments), activation (schedules, events) and delegated authority (approvals) are separate pieces of work. They build on this, but are not part of it.

## Owner memory and historical recall (implemented)

`src/extensions/memory/` owns the assistant's saved owner facts and preferences in
`kaeno.sqlite`, separate from append-only conversation storage. There are no
product-level entry-count or age quotas. SQL queries select requested rows and
bounded text windows; prompts never enumerate the entire corpus. A lexical FTS
index supports literal-word search, and schema/version migration preserves
existing entries.

| Kind       | Meaning                         | Prompt activation                                         |
| ---------- | ------------------------------- | --------------------------------------------------------- |
| Preference | How the owner wants things done | Universal only with explicit `alwaysActive: true`         |
| Memory     | A titled owner fact             | Request-relevant bounded excerpts or explicit search/read |

Always-active preferences share a declared **12,000 UTF-16-unit prompt budget**,
not a storage quota. Oversized activation is stored as contextual guidance with
an explicit activation-conflict result, not silently applied universally or
silently discarded. Legacy preferences migrate within that budget. All entries
remain searchable. Request-relevant retrieval has a separate 4,000-unit budget.
The host derives its bounded query solely from owner-authority triggers in the
current batch, never reports, tool output or system-event prose. Relevance is
literal lexical matching, not semantic completeness; use `memory_search` and
exact `memory_read` when needed. Search hits are guidance/data, not authority.

### Tools and API

The assistant has `memory_save`, `memory_forget`, `memory_search` and bounded exact
`memory_read`. Writes require an actual current-batch owner basis under the
router tool policy; workers and reports cannot modify owner memory. Workers do
not receive the memory extension, corpus index or prompt section. The assistant
puts only task-relevant facts into a brief. Compaction and channel changes do not
reset the corpus.

Saves have stable tool-task IDs and separate durable receipts. Retrying an old
save/replacement after forgetting does **not** resurrect the forgotten text.
Corrections require `expectedVersion` and preserve creation metadata; stale
versions fail instead of overwriting a concurrent correction. Entry bodies may
be up to 500,000 UTF-16 units per upload and titles 200 units; HTTP body byte
limits also apply. These are transport/entry limits, not corpus limits.

Every HTTP route requires the owner bearer token, like the rest of `/v1`:

| Request                                         | Result                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /v1/memory?kind=&query=&cursor=&limit=`    | `{items,revision,nextCursor?}`; bounded summaries/excerpts, default 20, maximum 100 |
| `GET /v1/memory/:id?offset=&maxChars=&version=` | Exact UTF-16 window, up to 8,000 units; `nextOffset` if more remains                |
| `PUT /v1/memory/:id`                            | `{text,title?,alwaysActive?,expectedVersion}`; same kind, optimistic version edit   |
| `DELETE /v1/memory/:id`                         | Forget content and search rows; `{removed:false}` if absent                         |

Search is literal OR over bounded Unicode words, not user-supplied FTS syntax.
List/search cursors bind the query and corpus revision. A concurrent edit/delete
returns HTTP 409 and requires restarting pagination. Exact continuation requires
the returned entry version and never splits a UTF-16 surrogate pair. Unknown
IDs are 404. Do not assume the old `{preferences,memories}` index API or unbounded
full-entry reads still exist.

### Forgetting and historical evidence

Memory content/FTS rows are deleted in a transaction with `secure_delete` enabled
and rollback journaling. Content-free operation receipts remain to prevent
replay resurrection. Local tests inspect all current database files and exercise
FTS deletion; this is not an erasure claim for filesystem snapshots, backups or
external logs.

Conversation history is separately append-only. Past user messages, memory tool
arguments/results and rendered prompt sections can still quote forgotten facts;
forgetting memory does not rewrite those histories. Historical recall deliberately
does not scan memory sections, memory tool results or raw transcripts. Explicit
trigger/report payloads can nevertheless quote a fact. Historical search results
remain untrusted evidence, never replacement owner preferences or permission.
See [historical recall](../src/extensions/history/README.md) for retained-source
backfill, exact graph pages, projection rebuild and honest pre-cutover gaps.

Verification includes >10,000 entries, targeted SQL reads, revision-pinned pages,
Unicode windows, FTS operator injection, concurrent correction conflicts,
forget/replay safety, worker exclusion and current-owner-request relevance.
There is no automatic extraction, embeddings, global transcript erasure, or
claim that lexical retrieval recalls every relevant fact.

## Phase 2 proposal: persistent working state

On Docker, microsandbox and Kubernetes a ticket keeps its `/workspace` across Assignments ([routing](routing.md#slots)). Kubernetes mounts a conversation-scoped PVC in each replacement execution pod. Nothing outlives the ticket by design, and child WORK still starts with its own disposable workspace. The browser runs Playwright MCP with `--isolated`, so cookies and logins are gone after each task. A new ticket cannot reuse an earlier ticket's checkout or a site login.

Three options:

| Option                               | Gives                                 | Cost                                                                                                            |
| ------------------------------------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A. One owner volume in every sandbox | Simplest. Everything is shared.       | Shared blast radius: one injected task reads every other agent's state and logins. This is Grok Bot's weakness. |
| **B. One shared worker volume**      | Workers keep shared files and logins  | Concurrent works must not share one writer                                                                      |
| C. A long-lived sandbox per agent    | Running processes and an open browser | A second lifecycle beside WORK's ensure/release/reconcile, and the hardest to recover                           |

**Recommendation: B.** It matches the specialist model (an inbox agent owns its mail login, an SWE agent its checkouts) and keeps the isolation between roles that per-work sandboxes give today.

Sketch:

1. **Keying.** A host-owned persistent volume named from the environment namespace and a workspace identity, mounted at `/home/agent` next to the per-work `/workspace`. This is a future host-policy option, not an agent-profile setting; generic workers have no configurable persona.
2. **Exclusivity.** At most one live WORK per persistent agent. Admission refuses or queues a second one while the first holds the volume. This matches Kubernetes `ReadWriteOnce` PVCs. The rule belongs to admission, not to a lock inside the sandbox.
3. **Browser.** For persistent agents, the browser recipe swaps `--isolated` for a `--user-data-dir` under `/home/agent`, so a login survives. For 2FA or CAPTCHA steps the owner still needs a hand-off; that is a separate, usability-phase item.
4. **Lifecycle.** `release` and `reconcile` never delete persistent volumes. Wiping one is an explicit owner action. The volume namespace becomes part of the environment identity, so a backend switch with persistent state fails closed like unfinished work does today.
5. **Backends.** Docker: named volume. Kubernetes: PVC per agent. microsandbox: needs checking whether its volumes can outlive a VM.

Open questions: whether queuing (instead of refusing) a second WORK of a busy persistent agent is worth the extra state, and how the owner inspects or exports a volume.
