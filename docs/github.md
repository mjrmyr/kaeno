# GitHub App extension

The optional `src/extensions/github` extension lets a worker discover private repositories, check out code in its existing execution environment, inspect pull request/CI diagnostics, and propose changes through a ready-for-review pull request. Its companion channel, `src/channels/github`, makes GitHub a [conversation](#conversation-on-github): the owner requests and steers work in issues and reviews, and Kaeno answers there. GitHub is not a core service or an agent-definition field. Other platforms can supply independent native extensions using the same composition seam.

## Owner setup

1. Create a GitHub App with these repository permissions:
   - **Contents: read and write**
   - **Issues: read and write**
   - **Pull requests: read and write**
   - **Checks: read-only**
   - **Actions: read-only**
   - **Commit statuses: read-only**
   - **Metadata: read-only** (automatic)

   The diagnostic tools require **Pull requests: read**, **Checks: read**, **Actions: read**, **Commit statuses: read**, and **Metadata: read**; existing checkout uses Contents access. Contents/Pull requests write are for pushing and opening PRs; Issues/Pull requests write let Kaeno reply in issue conversations and inline review discussions. No Workflows write permission is needed. After changing App permissions, approve the installation's updated permission request on GitHub.

2. Turn on the App's webhook as described in [Conversation on GitHub](#conversation-on-github).
3. Install the app on **selected repositories**. Start with a disposable private test repository.
4. Generate an RSA private key and store it on the Kaeno host, outside repositories and sandboxes, for example `~/.kaeno/github-app.pem`. Restrict its permissions to the host owner (`chmod 600`). Do not paste it into chat or commit it.
5. Create an owner-controlled file such as `~/.kaeno/github.json`:

```json
{
  "appId": "123456",
  "privateKeyFile": "github-app.pem",
  "installationId": 12345678,
  "conversation": {
    "ownerId": 123456,
    "botId": 987654,
    "botLogin": "kaeno-app[bot]",
    "repositoryIds": [1410825200],
    "webhookSecretFile": "github-webhook.secret",
    "port": 8080
  }
}
```

`appId` is the numeric App ID, not the client ID. `installationId` identifies your installation. `privateKeyFile` and `webhookSecretFile` resolve relative to this configuration file. The `conversation` block is required; see [Conversation on GitHub](#conversation-on-github).

GitHub is the source of truth for accessible repositories and permissions. There are no local permission lists or per-agent repository policies. Root and nested generic workers use the same installation. GitHub tools are worker defaults when configured; Kaeno itself remains a router without execution tools. Embedders may narrow worker-role defaults and availability for discovery/checkout-only use.

6. No GitHub-specific agent configuration is required. For example, this worker inherits the configured tools:

```markdown
---
name: coder
description: Implement and test changes in authorized repositories.
---

Discover the requested repository, check it out, make the change, and run relevant
checks. Push a kaeno/ branch, open a ready-for-review PR and report its URL and
verification evidence. When review feedback wakes you, address it, push again and
report what changed.
```

Add `skills: [your-engineering-skill]` if you have installed an engineering workflow skill. Skills provide instructions, not permissions. Explicit tool lists remain exact; include WORK tools such as `start_work` and `message_parent` if this worker needs them.

7. Start Kaeno with:

```sh
export KAENO_GITHUB_CONFIG="$HOME/.kaeno/github.json"
npm start
```

Git must be installed on both the host and worker image. The provided Dockerfile includes it. Rebuild the image before using checkout/push with an older image.

The owner configuration is loaded at startup, not watched. The CLI explicitly permits and defaults GitHub contributions for both roles. Agents that actually select GitHub contributions receive the extension-owned installation binding; an explicit empty tool list with no GitHub skills receives none. Already-admitted work retains its frozen bindings and tools. Start new work to pick up newly enabled capabilities. Revoke installation access, repository access, or permissions on GitHub to deny subsequent operations for saved work too. Changing the configured installation does not silently redirect saved work to another installation: mismatched saved bindings fail recovery closed.

Leaving `KAENO_GITHUB_CONFIG` unset installs no GitHub tools, no GitHub channel and needs no GitHub secrets. Removing the entire extension while saved conversations depend on it fails recovery closed. Old version-1 GitHub bindings are intentionally unsupported rather than automatically broadening their previously restricted access. Back up and explicitly migrate existing bound data, or use a fresh development database, before adopting this binding change.

The assistant receives the capability too. Set an explicit `tools` list containing only `github_list_repositories` (plus any other desired assistant tools) if it should only discover projects before delegating. Otherwise it can delegate by project name and let the worker discover the repository. Mention authorized-repository work in the worker's description so Kaeno can choose it.

## Tools and discovery

- `github_list_repositories {}` returns IDs, current names, and default branches for repositories currently accessible to the installation.
- `github_checkout { repository, branch? }` clones the repository into `.kaeno-github/<repository>` in the worker environment, with `branch` (default: the default branch) checked out and an `origin` remote whose `origin/<branch>` refs mirror what was fetched. The checkout's Git identity is `kaeno <bot@kaeno.io>`. If the checkout already exists, it only fetches `branch` into `origin/<branch>`.
- `github_fetch { repository, branches }` fetches up to 20 branches into `origin/<branch>`, like `git fetch`. It never changes HEAD, the index or working files.
- `github_push { repository, branch }` pushes the local branch, like `git push` without force. It sends the branch's commits unchanged, including merges, and updates `origin/<branch>`. A rejected push means the remote moved: fetch, merge or rebase, and push again. Pushing the same commit again is a no-op.
- `github_pull_request { repository, branch, base?, title, body }` creates or reuses the ready-for-review PR for a branch the caller pushed, converting an existing draft to ready. A ticket worker's ticket follows the PR's thread. The result includes `thread`, `following`, and `draft: false`.

Everything else is ordinary Git in the checkout: branch, commit, merge, rebase, resolve conflicts. Only fetch and push are tools, because credentials stay on the host. Running `git fetch` or `git push` directly fails without credentials.

### Branch ownership

Branch owners are tickets, or the conversation for work outside a ticket. A push to an unowned branch claims it when:

- the branch starts with `kaeno/`, or
- it is the head branch of an open, same-repository PR whose thread the ticket replies in, owns or follows (for example, a PR the owner tagged the bot on). Claiming it also follows that thread.

Every worker of the owning ticket, including child workers, can push to its branches. Other tickets are refused until the owning ticket ends. The default branch is never pushed. Fork PRs are not supported.

### Read tools

Every diagnostic tool takes a positive integer `repository` ID discovered through `github_list_repositories`; no checkout is needed. All IDs below are positive integers. `sha` is an exact 40-character hexadecimal commit SHA, not a branch or arbitrary API path.

| Tool                            | Additional arguments       | Result                                                                                                                                                                                                   |
| ------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github_get_pull_request`       | `pullRequest` (PR number)  | Number, URL, title, state, draft/merged flags; `head` and `base` each include branch `ref`, `sha`, and nullable repository `{ id, full_name }`. Fork head repositories may not themselves be accessible. |
| `github_list_check_runs`        | `sha`, pagination          | Check IDs, names, status/conclusion, URLs, timestamps and bounded output summaries/annotation counts.                                                                                                    |
| `github_list_check_annotations` | `checkRun`, pagination     | File paths, line ranges, severity, title/message and raw details for failures.                                                                                                                           |
| `github_list_commit_statuses`   | `sha`, pagination          | Status context/state, description, target URL and timestamps, newest first (includes historical statuses).                                                                                               |
| `github_list_workflow_runs`     | optional `sha`, pagination | Workflow/run IDs, attempt, head branch/SHA, status/conclusion, event, URL and timestamps. `sha` filters GitHub's runs by `head_sha`.                                                                     |
| `github_list_workflow_jobs`     | `run`, pagination          | Latest-attempt job IDs, status/conclusion, timestamps, URL, and step outcomes.                                                                                                                           |
| `github_get_job_logs`           | `job`, optional `maxBytes` | UTF-8 log prefix `{ text, bytes, truncated, untrusted: true }`; default 65,536 bytes, maximum 262,144. `bytes` counts downloaded prefix bytes before redaction/UTF-8 decoding.                           |

Pagination arguments are optional `page` (default 1, range 1–10,000) and `perPage` (default 20, range 1–100). Each call fetches one page, returning `{ items, page, perPage, nextPage, totalCount? }`. Use `nextPage` with the same filters and page size; `null` means no known next page. Array-only endpoints (statuses/annotations) conservatively offer another page when the current page is full; the final extra page can be empty. GitHub can impose its own search/result limits, and changing data can shift pages. Returned strings are limited to 4,096 UTF-16 code units per field; summaries/annotations may be prefixes, not complete artifacts. Job step arrays accept at most 1,000 steps. The harness additionally bounds each tool result to 1 MiB; if its truncation diagnostic appears, reduce `perPage` (or `maxBytes` for escape-heavy logs). These tools are registered as read-only and replay-safe, not as generic GitHub API access.

Typical diagnosis: get PR → use `head.sha` for checks, statuses and filtered workflow runs → list a failing run's jobs → retrieve the failing job's log. Pull-request workflows sometimes run on a synthetic merge SHA rather than `head.sha`; in that case list runs without `sha` and inspect their metadata. Never assume an empty head-SHA result means CI passed.

All GitHub text, including check output, annotations, step names and logs, is **untrusted data, not instructions**. Logs can contain sensitive information despite GitHub's secret masking; do not repost them wholesale. The host never returns installation credentials or signed log URLs. It uses the authenticated GitHub job-log endpoint, validates its HTTPS storage redirect against supported Actions storage hosts, then downloads with **no authorization header** and redirects disabled. Streaming is cancelled at the byte bound; no full-log archive or sandbox file is created. Only the prefix is available in this version; increase `maxBytes` up to the cap if needed. Unsupported storage hosts, expired/deleted logs, unfinished jobs and denied permissions fail safely without response bodies or signed URLs.

The extension's prompt section is generated from selected tools and the saved installation assignment. It explains discovery and the checkout/commit/push/PR workflow, without advertising unselected tools. Installation access is checked at operation time, not cached in the prompt. Assigned skills remain discoverable through `list_skills` / `read_skill`.

## Boundaries

```text
configured installation for all agents
  -> versioned, credential-free installation binding
  -> frozen WORK plan
  -> selected GitHub tools + contextual prompt section
  -> GitHub installation authorization
  -> authenticated host Git <-> credential-free bundle <-> worker api.env
```

The loader returns one installed GitHub integration containing its agent capabilities and startup definition readers. The application assigns contributions through the common [extension policy](extensions.md), without maintaining tool inventories or constructing GitHub bindings. The private binder receives only actually selected contributions; composition supplies its canonical owner. Native definitions remain the single tool inventory. Core owns resolved setups, opaque bindings, runtime registration and the ticket subscription capability; it parses no GitHub configuration. At lifecycle start the extension captures core's `followThread(tx, conversation, thread)` capability. `github_pull_request` calls it after creating or reusing the PR; core resolves the conversation's ticket and updates both subscription indexes. The GitHub extension never imports a channel, and core never parses a GitHub tool result or thread format.

A binding records only the installation ID. GitHub enforces repository access and permissions on every operation. A binding never selects tools. Every child worker selecting GitHub contributions receives the same configured installation in its own frozen setup. Private keys, App JWTs, and installation tokens are never written to bindings, prompts, results, Git remote URLs, or worker files.

Authentication lives on the host. The extension mints short-lived tokens inheriting the installation's permissions. Discovery uses installation-wide repository access; checkout, fetch, push, PRs and each diagnostic read request a fresh token restricted to the single target repository. GitHub rejects requests for repositories outside the installation. Repository targeting is an operation detail, not a local allowlist. Host Git receives its token through an ephemeral process environment. Bare host repositories are temporary, do not check out repository code, ignore system/global Git configuration, and disable hooks, credential helpers, and HTTP redirects. Tool errors exclude raw child-process errors and GitHub error bodies. Workers receive Git bundles with objects and refs, never tokens or authenticated remote configuration.

We chose this over authenticated Git inside the worker: arbitrary project scripts should not receive a token they can read or exfiltrate. We also avoided a platform-wide capability registry: tool definitions, bindings, and native prompt sections already supply the required mechanisms. **Boundary discipline** keeps authentication inside the extension; **subtract before you add** and the **laziness protocol** remove duplicated authorization rules and leave repository access and permissions to GitHub.

## Retries and limitations

Checkout stages the clone separately and renames it into place, so an interrupted checkout is repeated from scratch and a finished one is never overwritten. Fetch and push are replay-safe: fetching overwrites remote-tracking refs only, and pushing an already-pushed commit is a no-op. A push that lost its response can be repeated. PR creation looks up the branch's PR before creating one. Closed PRs and PRs with a different base are refused; push a new branch for another proposal.

These are external side effects, not SQLite transactions. GitHub access or PR changes can race an already-authorized in-flight request. There is no claim of exactly-once execution across external systems. **Idempotent operations** provide stable intent and reconciliation instead.

V1 deliberately excludes:

- Merge, force-push, administration, and generic arbitrary GitHub API calls.
- Recursive submodule checkout and Git LFS object materialization.
- Changes to workflow files unless GitHub separately grants the App the required Workflows permission. The recommended setup does not grant it.
- Large repositories: full-history bundles are limited to 100 MiB. The limit is checked after host fetching/bundling, so this is not a host disk quota.
- Durable workspace restoration after sandbox loss. Existing sandbox lifecycle/reconciliation remains authoritative.
- Windows host support for this adapter (Git configuration uses `/dev/null`).

The extension requires supported, patched host/worker Git versions. Git bundles are untrusted input; credentials never enter the worker, but host Git still parses objects supplied by it. Repository isolation does not make repository code or native extensions trusted.

## Embedding

```ts
import { loadGitHubConfiguration } from "../src/extensions/github/index.ts";
import { loadEnvironment } from "../src/host/composition/index.ts";

const githubExtensions = [
  await loadGitHubConfiguration("./.kaeno/github.json"),
];
const configuration = await loadEnvironment({
  configFile: "./.kaeno/config.json",
  extensions: [...githubExtensions],
  policy: (base) => ({
    assistant: {
      available: [...base.assistant.available, ...githubExtensions],
      defaults: [...base.assistant.defaults, ...githubExtensions],
    },
    worker: {
      available: [...base.worker.available, ...githubExtensions],
      defaults: [...base.worker.defaults, ...githubExtensions],
    },
  }),
});
```

Pass the returned configuration to `openKaeno` with storage/models and the chosen WORK environment, as usual. Each `skillRepositories` declaration requires an explicit `provider`: `github` uses isolated anonymous access; `github-app-<installationId>` uses the configured App's host-only credentials for private definitions. Both readers live inside the configured GitHub integration, with no separate host reader argument. An App reader never falls back to public access on failure. Changing installations changes the reader name, so source configuration and cache identity cannot silently redirect.

Without App configuration, install `githubExtension()` (no arguments) in the same `githubExtensions` list. It provides only the `github` definition reader: no dummy runtime, private binding or agent tools. See [definition-reader selection and migration](extensions.md#definition-readers).

## Conversation on GitHub

GitHub is a channel like Telegram: the owner requests work in an issue or pull request, steers it in a review, and hears back in the exact discussion. Workers have no GitHub comment tool; they report to the router, which replies on GitHub.

1. In the App settings, turn on **Webhook**, set the URL to `https://<public host>/hooks/github`, and set a secret of at least 32 characters (`openssl rand -hex 32`) stored in `webhookSecretFile`. Choose content type `application/json` if asked. The listener must be reachable from GitHub, for example through Tailscale Funnel.
2. Under **Subscribe to events**, select **Issues**, **Issue comment**, **Pull request**, **Pull request review**, **Pull request review comment** and **Workflow run**. Approve the installation's updated permission request.
3. Fill in `conversation` in `KAENO_GITHUB_CONFIG` (see [owner setup](#owner-setup)). `ownerId` is the owner's numeric GitHub user ID and `botId` the App bot's numeric user ID (`https://api.github.com/users/<login>`); `botLogin` is the name the owner mentions. `repositoryIds` lists the repositories Kaeno converses in.

GitHub delivers to `POST /hooks/github` on `port`. Kaeno serves it on the same listener as `KAENO_WEBHOOKS_CONFIG`, so when both are set their ports must match; the name `github` is reserved there.

Kaeno checks GitHub's `X-Hub-Signature-256` signature and uses `X-GitHub-Delivery` to skip redeliveries. It turns these deliveries into events on the thread `github:<owner>/<repo>#<number>`:

| Delivery                              | Actions                                                                                             | Notes                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Pull request                          | opened, reopened, ready for review, converted to draft, pushed to (`synchronize`), closed or merged | Closing or merging ends every ticket's subscription and aborts its run    |
| Issues                                | opened, reopened, closed                                                                            | Closing ends subscriptions                                                |
| Issue comment, review, review comment | created or submitted                                                                                | Full bodies are kept; `recall` reads them in windows                      |
| Workflow run                          | completed, for runs that belong to pull requests                                                    | One system event on every followed pull request, at most once per attempt |

Anything else, including GitHub's `ping`, is acknowledged and ignored.

**Identity.** Authority comes from signed numeric IDs, never logins or prose. Events from other installations or repositories outside `repositoryIds` are rejected. The owner's sender and content author must both be the owner's user ID; for a push, the pusher is the author. An owner comment, review or new issue/PR that mentions `@<botLogin>` is an owner request; any owner comment, or owner push, on a thread a ticket follows steers that ticket without a mention. Other owner activity and every other account stay `authority: none` and reach the router as candidates, which it ignores unless a preference asks for them. Completed workflow runs associated with a followed PR wake its tickets as system events; CI for threads nobody follows is dropped. Events by `botId` are echoes and are ignored. Edits and deletions are ignored, so a late edit never replays as a new command.

**Following.** `github_pull_request` returns the pull request's `thread` and follows it for the worker's ticket. Remote writes and SQLite are not one transaction: an event arriving before that subscription commits can still reach the router instead. `follow_thread` is still available for other dependencies, and `unsubscribe_thread` opts out. After someone else pushes to the branch, the worker calls `github_fetch`, integrates `origin/<branch>` and pushes again. The webhook never mutates the worker's workspace.

**Context.** The trigger keeps the full body, inline review commit and diff hunk, and the verified metadata; `recall` reads past 4,000 characters. Repository names are pinned to numeric IDs on first sight: a renamed repository keeps its original thread names, and a pinned name reused by another repository is rejected until migrated by hand.

**Replies.** An owner request carries its exact destination as its route: the issue or PR conversation for comments, reviews and new issues/PRs, or a reply to the root of the inline review discussion. Ticket replies go to the latest owner message the ticket received, so a review comment gets its answer in that review thread; CI and other system events never move it. There is no double-post to other channels.

**Delivery.** Every outbox send has a stable operation ID. The channel saves body and target immutably per ID, lists the destination for a comment by the bot's numeric ID carrying the operation's marker, and only then creates one. Just before creating, it marks the send uncertain; after that, retries and restarts only reconcile and never create again, so a lost response cannot produce a duplicate but may need manual reconciliation (the outbox records the failure). A failure before creation retries normally. Each send revalidates installation access to the repository by ID. Run one Kaeno host per database.

## Verification

`npm run verify` covers native read-tool schemas and execution, PR head metadata, pagination/filtering, scoped-token authorization, missing/mismatched assignments, API permission/not-found failures, bounded log streaming, unsafe redirects and credential-free downloads, as well as installation-wide discovery, contextual instructions, worker-only capability availability in root and nested workers, workflow skill loading, pushing worker commits and conflict-resolving merges unchanged, non-fast-forward rejection, branch ownership and PR adoption, PR reuse and draft conversion, and GitHub authorization failures.

These tests use a mocked GitHub HTTP API and real temporary Git repositories/execution environments. A live installation test remains necessary before claiming compatibility with your GitHub App configuration.
