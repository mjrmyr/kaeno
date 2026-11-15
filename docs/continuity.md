# Personal continuity

An always-on agent has to remember who it works for and keep what it was working on. Kaeno splits this into two parts:

| Part                     | Means                                                          | Status            |
| ------------------------ | -------------------------------------------------------------- | ----------------- |
| Owner memory             | Preferences and facts, held by the router for every channel    | **Phase 1 (now)** |
| Persistent working state | Files, checkouts and browser logins that outlive a single WORK | Phase 2 proposal  |

Ownership (goals, commitments), activation (schedules, events) and delegated authority (approvals) are separate pieces of work. They build on this, but are not part of it.

## Phase 1: owner memory

`src/extensions/memory/` is the `kaeno-memory` extension, installed by the host for the assistant. Memory has two kinds of entry:

| Kind       | Is                                     | In Kaeno's prompt                                               |
| ---------- | -------------------------------------- | --------------------------------------------------------------- |
| Preference | How the owner wants things done        | In full only with `alwaysActive: true`, otherwise when relevant |
| Memory     | A fact, with a title and a longer body | Bounded excerpts when relevant to the current owner request     |

There is no limit on the number of entries. The prompt never lists the whole corpus: it carries the entry count and revision, every always-active preference, and up to 10 excerpts that match the current owner request. Kaeno finds anything else with `memory_search` and reads exact text with `memory_read`.

- **State.** Tables in Kaeno's own database, `kaeno.sqlite` in `KAENO_DATA_DIR`, not a pi-durable document: `memory_entries` for the content, an FTS5 external-content index over titles and text, `memory_offsets` for windowed reads of large bodies, `memory_meta` for the revision and entry count, and content-free `memory_receipts`. It is independent of threads, so it survives `reset` and is shared by every client. See [forgetting](#forgetting) for why it lives outside pi-durable.
- **Tools.** `memory_save({ kind, title?, text, alwaysActive?, replaces?, expectedVersion? })`, `memory_forget({ id })`, and the read-only `memory_search({ query, kind?, cursor?, limit? })` and `memory_read({ id, offset?, maxChars?, version? })`. A body holds up to 500,000 UTF-16 units and a title up to 200. A preference is one line; a memory needs a title. Only preferences can be always active.
- **Prompt.** A `memory` section renders before each router request. Always-active preferences share a 12,000-unit budget: saving one that would exceed it stores it inactive and says so, instead of silently applying or discarding it. Request-relevant excerpts have a separate 4,000-unit budget. Their query comes only from owner-authority triggers in the current batch, never from reports, tool output or system events.
- **Search.** Literal words joined with OR, not user-supplied FTS syntax. Relevance is lexical, so a search can miss a fact phrased differently.
- **Versions.** Every entry has a version. Corrections through `replaces` or the API need the current `expectedVersion`; a stale one fails instead of overwriting a concurrent edit. Reads return windows of at most 8,000 units that never split a surrogate pair; continuing at an offset requires the version of the first window.
- **Idempotency.** An entry's ID is `m<tool task id>`. Save and forget record a receipt, so a replayed `memory_save` changes nothing, and replaying a save after its entry was forgotten does not bring it back.

### HTTP API

The owner can browse and edit memory directly, without a turn:

| Request                                         | Does                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /v1/memory?kind=&query=&cursor=&limit=`    | A page `{ items, revision, nextCursor? }` of summaries with excerpts; default 20, at most 100 |
| `GET /v1/memory/:id?offset=&maxChars=&version=` | An exact window of up to 8,000 units, with `nextOffset` if more remains                       |
| `PUT /v1/memory/:id`                            | `{ text, title?, alwaysActive?, expectedVersion }`; the kind is kept                          |
| `DELETE /v1/memory/:id`                         | Forget it; `{ removed: false }` if it was already gone                                        |

A cursor is bound to its query and the corpus revision: after any change, it fails and pagination restarts. A version conflict is HTTP 409 with `memory_version_conflict`. Like the rest of `/v1`, these routes require the bearer token.

### Authority

Memory steers every future turn, so a write is a durable prompt injection if the wrong party can make it. Existing structure enforces the rules; nothing new is needed:

- `memory_save` and `memory_forget` are mutating, so the router's tool policy (`routerToolPolicy`) admits them only with a **basis**: the ID of an owner message in the batch in front of the router (see [routing](routing.md#authority)). A work report, which is untrusted data, cannot save or forget an entry. If a report contains something worth keeping, Kaeno can save it on the owner's next message.
- The host (`src/host/main.ts`) makes the memory extension available to and default for the **assistant** only. It is not in worker availability, and worker setup is validated against that role boundary. Workers also never see the memory section. They browse untrusted sites inside sandboxes, so the orchestrator copies only the facts a task needs into its brief.

The basis check runs when the tool is invoked. Because memory is outside pi-durable, it is not in the same transaction as the write.

The host assistant-role policy selects memory tools; external agent profiles are not supported.

### Forgetting

pi-durable storage is append-only: a change is a new revision, and older revisions stay in `durable.sqlite`, even after a document is retired. Memory in a pi-durable document could therefore only be hidden, not forgotten. That is why memory lives in `kaeno.sqlite`:

- `memory_forget` and `DELETE /v1/memory/:id` delete the row; triggers remove its FTS and offset rows in the same transaction.
- `PRAGMA secure_delete` overwrites the freed pages with zeros, and the FTS index uses `secure-delete`. The store refuses to open where FTS5 lacks it.
- The connection uses a rollback journal, not WAL, so deleted text does not linger in a WAL file until a checkpoint. The store refuses to open on a WAL connection.

A test checks that a forgotten entry's text is absent from every file in the data directory. Receipts keep only operation and entry IDs, never content.

What forgetting cannot reach is the conversation history in `durable.sqlite`: the `memory_save` call that stored the entry, Kaeno's replies about it, and the memory section as rendered into each existing thread. The router may still see an older section above the current one until its context is compacted (`/new`).

### Not in phase 1

- Embedding search. Retrieval is lexical and does not claim to find every relevant fact.
- Automatic extraction from conversations. Saving stays a deliberate model action on a user turn.
- Erasing what conversations said about a forgotten entry. That would mean rewriting append-only durable history.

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
