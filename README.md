# Kaeno

> in one sentence, what is kaeno?
> why did i build kaeno?
> -> should mention dots, grok bot, muse, pi, pi durable (my inspiration for this project)
> how was kaeno build?
> -> should explain the principles, and primitives used
> how to get kaeno up and running?

Kaeno is a small, self-hosted durable agent host. One long-lived **router** conversation receives every event from every channel and keeps the owner's work continuous; each task runs as a **ticket** in its own isolated worker conversation, and follow-ups in a ticket's thread go straight to its worker. Routing, tickets, deliveries and WORK orchestration use one pi-durable runtime; see [routing](docs/routing.md). Kaeno has one repository-owned persona and delegates to generic pi-durable workers. Skills supply specialization; no external agent definitions or named worker personalities are required. WORK freezes its resolved setup at root admission, and the durable core never reads skill source files.

The CLI loads one owner configuration using `KAENO_CONFIG` (default `.kaeno/config.json`). It names skill repositories and optional local skill directories. All configured skills are assigned to Kaeno and generic workers by default; `skills: ["source:name", "source:*"]` selects a subset, and `skills: []` selects none. Source acquisition and the immutable cache are host-side. Kaeno's identity and instructions live in [`src/host/composition/persona.ts`](src/host/composition/persona.ts), not Myriad. The model defaults to `openai/gpt-6.1-sol`; `defaultModel` overrides it, and `KAENO_DEFAULT_MODEL` takes precedence.

By default, the router and every worker have `list_skills` and `read_skill`, even with no assigned skills. They discover assigned skill IDs and descriptions with `list_skills`, then load relevant instructions with `read_skill`. An empty list means none are available for automatic use.

## Run

Node.js 26 or newer:

```sh
npm ci
mkdir -p .kaeno
cp kaeno.config.example.json .kaeno/config.json
cp docker.config.example.json .kaeno/docker.json
export OPENAI_API_KEY=...
export KAENO_DATA_DIR="$PWD/.kaeno/data"
npm start
```

Kaeno (the router) has the routing tools by default: `route`, `reply`, `recall`, `list_tickets`, `message_ticket` and `stop_ticket`, plus owner memory, routine proposals and skills. It has no execution tools: GitHub, MCP, browser and coding tools belong to workers, and role policy keeps execution tools out of its setup. A generic worker is always configured by the CLI, even with no skills or source definitions.

Edit `kaeno.config.example.json` to choose skill repositories and a model. The example pins Myriad skills; update the pin intentionally. Copy the configuration locally and use a persistent source cache. Each repository declaration explicitly selects a skill reader `provider`; `github` reads public repositories and needs no credentials or agent tools. See [definition readers](docs/extensions.md#definition-readers).

The CLI uses Docker for worker environments by default. Select Docker, [microsandbox microVMs](docs/microsandbox.md), or the optional [Kubernetes extension](docs/kubernetes.md) through `execution.provider` and `execution.configFile` in `KAENO_CONFIG`; see [execution backend configuration and safe switching](docs/execution.md). A generic worker can delegate independent tasks to another generic worker, subject to the configured `KAENO_WORK_MAX_DEPTH` and concurrent-work limit. WORK freezes the resolved worker settings when the root work is admitted; later file changes affect only newly admitted work after restart.

Skills keep their `SKILL.md` directory-package format and assets. A `source:*` skill selector expands deterministically and saves concrete skill snapshots. Worker setup is built from the shared model and host-owned tool defaults, not agent frontmatter.

A skill has `name` and `description` frontmatter, an optional supported `disable-model-invocation` flag, a Markdown instruction body, and optional relative assets. Skills provide knowledge only; they do not grant tools or credentials. Skill discovery and reading use each conversation's saved bindings, not a live global catalog. `list_skills` excludes skills marked `disable-model-invocation`; explicitly requesting an assigned skill with `read_skill` remains supported. Binary assets are retained and returned as base64. Scripts and asset bytes are not implicitly mounted or executed in the sandbox. When an explicit tool list omits `read_skill`, visible assigned skill instructions are rendered inline instead of granting a hidden tool.

The CLI's HTTP adapter listens on `PORT` (default `8080`). `POST /v1/threads/:key/turn` sends an owner message on that thread, `GET /v1/threads/:key/replies` reads what Kaeno sent there (the direct reply carries the client's `requestId`), `POST …/stop` stops the thread's tickets and `POST …/reset` compacts the router's context. `GET /v1/tickets`, `GET /v1/tickets/:id` and `POST /v1/tickets/:id/stop` inspect and stop tickets. Every route except `GET /healthz` requires `Authorization: Bearer <KAENO_TOKEN>`; Kaeno refuses to start without a `KAENO_TOKEN` of at least 32 characters (for example `openssl rand -hex 32`). The token is the access control, not the network: worker sandboxes can usually reach the host's ports, so a firewall or Tailscale ACL alone does not keep them out. It travels in plain text over HTTP, so use it over Tailscale or behind TLS. Disconnecting a client does not cancel an admitted turn.

## Model credentials

Provider API keys come from the environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`). An OpenAI subscription login is stored in a writable host-only file, `KAENO_AUTH_FILE` (default `~/.kaeno/auth.json`), created with `npm run auth -- login openai [--output <file>]`. Kaeno refreshes and rotates those tokens in place, so the file must stay writable and persistent.

To provision a login from a read-only source such as a Kubernetes Secret, set `KAENO_AUTH_SEED_FILE` to that file. At startup Kaeno imports it into `KAENO_AUTH_FILE` once per distinct seed: an unchanged seed is ignored so refreshed tokens survive restarts, and a changed seed (a new login) replaces the live credentials. After the first refresh the seed's own tokens are spent, so it only helps on a fresh `KAENO_AUTH_FILE`. A configured seed that is missing or invalid fails startup.

## Owner memory

Kaeno keeps a durable memory of its owner in the router, kept across compaction. There is no limit on how much it keeps. **Preferences** (how you want things done) marked always-active are in its prompt in full; other preferences and **memories** (facts) appear as excerpts when they match your current request, and Kaeno finds the rest with `memory_search` and reads exact text with `memory_read`. Only your own messages can change memory: every change cites the message asking for it, and work reports are untrusted and cannot. Workers never see memory; the router puts the facts a task needs into its note. Browse, search and edit it with `GET /v1/memory`, `GET`/`PUT`/`DELETE /v1/memory/:id`.

## Routines

A routine is work that runs on its own schedule: each run is a ticket for the generic worker with its instructions, started without a router decision because you approved the routine. Its report reaches the router, which relays it to the routine's thread.

Ask Kaeno ("check my PRs every weekday at 8") and it **proposes** the routine as a change, for example `c17`. Nothing changes until you approve it: `/kaeno-approve c17` (or `/kaeno-reject c17`, `/kaeno-changes`) in Pi, or `POST /v1/routines/changes/c17/approve` / `reject`. Changing or deleting a routine works the same way. A proposal is applied exactly as proposed, and one made against an older version of a routine is refused. Kaeno can propose only by citing your own message, never from a work or routine report, and it cannot start runs.

You can also manage routines directly:

```sh
curl -X POST localhost:8080/v1/routines -d '{
  "name": "PR check",
  "instructions": "Check open PRs in mjrmyr/kaeno and report failing checks.",
  "schedule": { "at": "08:00", "timeZone": "Europe/Berlin", "days": [1, 2, 3, 4, 5] }
}'
```

`schedule` is `{ "every": <minutes> }` or `{ "at": "HH:MM", "timeZone": "<IANA zone>", "days"?: [1-7] }` (1 = Monday). Optional: `thread`, where reports go (default `routines`; Kaeno's proposals default to the thread you asked in), `timeoutMinutes` (default 60; a longer run is cancelled) and `enabled`. Runs never overlap, and after downtime only the latest missed run starts. Runs never overlap; a new run ends the previous run's ticket. `GET /v1/routines` lists them; `PUT` and `DELETE /v1/routines/:id` change or remove one; `POST /v1/routines/:id/run` starts a run now.

## Telegram

Set `TELEGRAM_BOT_TOKEN` and point `KAENO_TELEGRAM_CONFIG` at a file with `{ "allowedChatIds": [<your chat ID>] }`. Each allowed private chat is your main thread with Kaeno. Send text, a photo (with an optional caption) or an image sent as a file (JPEG, PNG, GIF or WebP, up to 5 MB). Images go to the router's and the worker's models as they are, so those models must accept images.

Each task Kaeno takes on gets a thread of its own. With `"topics": true` (enable the bot's threaded mode in BotFather) that is a topic of the chat; otherwise, or when Telegram refuses to create one, it is a reply chain on your message. Messages in a ticket's topic, or replies to Kaeno's messages about it, go straight to its worker. Kaeno's messages there stay under 100 words. Commands: `/jobs` lists tickets, `/show k3` shows the latest report, `/cancel k3` stops one, `/stop` stops the ticket of the thread you are in (in the main chat: all of them), `/new` gives Kaeno a fresh context and leaves tickets running.

## Webhooks

Your own systems can report to Kaeno through webhooks, on a listener separate from the API. Set `KAENO_WEBHOOKS_CONFIG` to an owner-controlled file:

```json
{
  "port": 8081,
  "sources": [
    {
      "name": "homelab",
      "secretFile": "homelab.secret",
      "trust": "all"
    }
  ]
}
```

Each source receives `POST /hooks/<name>` and takes `{ "id", "thread", "actor", "text", "closes"? }` signed with HMAC-SHA256 of the raw body under its secret (at least 32 characters, in a file next to the config), sent as `X-Kaeno-Signature-256: sha256=<hex>`. The example reads the secret from its file inside the signing process, so it never appears on a command line, in `ps` or in shell history:

```sh
body='{"id":"backup-2026-11-08","thread":"backups","actor":"nightly","text":"Backup failed: disk full"}'
sig=$(printf %s "$body" | node -e 'const { readFileSync } = require("node:fs"); const key = readFileSync("homelab.secret", "utf8").trim(); process.stdout.write(require("node:crypto").createHmac("sha256", key).update(readFileSync(0)).digest("hex"))')
curl -X POST localhost:8081/hooks/homelab -H "X-Kaeno-Signature-256: sha256=$sig" -d "$body"
```

GitHub is not a webhook source but a channel of its own, configured in `KAENO_GITHUB_CONFIG` and served at `/hooks/github` on the same listener. Its secret is set through the owner API (`PUT /v1/webhooks/github`) and kept in `kaeno.sqlite`; see [Conversation on GitHub](docs/github.md#conversation-on-github).

`trust` decides who counts as one of your systems: `"all"` for a source only you send to, or `{ "actors": [...] }` for a source that also relays other people's events. Your systems' events reach and wake the tickets following their thread (`homelab:backups`), labelled as data: they grant nothing and answer no question. Anyone else's never reach a worker. `id` deduplicates redeliveries; `"closes": true` ends every ticket's subscription to the thread after delivering the event. See [who can reach a worker](docs/routing.md#who-can-reach-a-worker).

## Embed and extend

The embedding entry point is `openKaeno` in `src/core/application/index.ts`. Callers supply resolved native assistant settings and explicitly install pi-durable extensions. WORK takes one `work.setup`: the resolved generic worker model, instructions, tools and bindings. `openKaeno` validates it against approved worker tools and installed binding owners. `loadEnvironment` in `src/host/composition/index.ts` provides the built-in persona and skills-only composition for local, Docker and Kubernetes hosts; source acquisition and skill catalogs do not enter durable core.

Agent-facing extensions expose tools and skills through an [extension contribution boundary](docs/extensions.md), backed by a small native runtime projection. The application installs extensions and separately sets availability and defaults; role defaults determine the resolved assignments. Private binding production and skill snapshots are handled by composition, not extension-specific host wiring.

Native extensions are trusted process code, fixed before the harness opens. There is no hot loader or plugin marketplace. Skill Markdown is data, not executable extension code. An agent may author a patch or a future native extension, but adopting that code into the running process remains an owner-controlled release decision.

## Private repository work

Kaeno works on [GitHub](docs/github.md) as a bot user account. Put the bot's token in the `github` and `github-git` [egress endpoints](#egress-endpoints) and workers use plain `git` and the REST API from their sandbox, guided by the `kaeno:github` skill: clone, push branches, open ready-for-review PRs and diagnose CI. Set `KAENO_GITHUB_CONFIG` to an owner-controlled file to make GitHub a conversation channel too: verified owner mentions request work, review comments steer it, and Kaeno replies in the exact issue or review discussion. GitHub's collaborator permissions and repository rules control what the bot may do, with no duplicated per-agent policies.

## Data directory

`KAENO_DATA_DIR` (default `/data`) holds two SQLite files:

- `durable.sqlite`: pi-durable storage only (the router and ticket conversations, triggers, threads, tickets, tasks, documents). Its history is append-only.
- `kaeno.sqlite`: Kaeno's own state, such as owner memory, where deleting really deletes.

Back up both together.

## Durability and scope

Definitions used by admitted work are frozen. On restart, missing task definitions or a changed execution environment identity fail closed rather than silently changing running work. Removed tools, extensions and binding owners do not: saved conversations and work continue without them. Finish or cancel work with its original backend before switching. Take a consistent SQLite backup before opening a changed release; opening the harness writes recovery reconciliation state. External side effects are not transactional with SQLite and may be uncertain after a crash.

Kaeno always includes both the router and WORK. Programmatic callers must supply `work` with the generic setup and approved tools. Worker plans contain that single setup, not an agent catalog. This is a development-time schema change: there is no migration for previous multi-agent WORK plans or agent-bearing routine tables/proposals; use a fresh development database. Configuration is skills-only, and unknown keys are rejected by the normal schema validator.

See the [core entry point](src/core/application/index.ts), [WORK implementation](src/core/work/work.ts) and [extension composition tests](test/integration/extensions.test.ts).

```sh
npm run verify
```

### WORK browser tools

The official Playwright MCP integration exposes browser tools directly to worker models,
with one isolated stdio session inside each WORK sandbox. Browser tools are included in WORK
defaults through worker role policy; host execution is forbidden.
No browser proxy service or opt-in environment variable is required. See
[browser MCP prerequisites and lifecycle](docs/browser-mcp.md) for the existing WORK network
boundary, its limitations, and sandboxed Chromium runtime requirements. No deployment security
settings are relaxed automatically.

## Egress endpoints

Workers call credentialed services through owner-configured egress endpoints, without ever seeing the credentials. Set `KAENO_EGRESS_URL` to the gateway's address as sandboxes reach it, for example `http://kaeno.kaeno.svc.cluster.local:8090` in Kubernetes. The gateway listens on `KAENO_EGRESS_PORT` (default `8090`). Without `KAENO_EGRESS_URL` it is off.

Only the owner manages endpoints, through the API:

```sh
curl -X PUT localhost:8080/v1/egress/linear -H "authorization: Bearer $KAENO_TOKEN" -d '{
  "upstream": "https://api.linear.app",
  "headers": { "Authorization": "..." }
}'
```

`GET /v1/egress` lists endpoints with their header names, never their values; `DELETE /v1/egress/:name` removes one. Endpoints live in `kaeno.sqlite`. The host uses them too: the [GitHub channel](docs/github.md#conversation-on-github) posts its replies through the `github` endpoint.

Every sandbox command gets `KAENO_EGRESS_URL` with a token for its worker conversation, on every execution backend. A worker calls `$KAENO_EGRESS_URL/linear/graphql` and the gateway forwards it to `https://api.linear.app/graphql` with the configured headers, replacing any the sandbox sent. Workers cannot name a host: paths that would leave the upstream are refused, redirects are returned rather than followed, and configured header values (and the token after an auth scheme such as `Bearer`) are replaced with `[redacted]` in response headers and bodies. Each call is logged with its conversation. An extension can declare which responses create a thread, such as GitHub's `201` on opening a pull request; the gateway then has that conversation's ticket follow that thread before the sandbox sees the response, so events on it wake the ticket without the worker subscribing. Tokens are signed with a key generated at startup, so a restart revokes them; running sandboxes get fresh ones with their next command. What a credential may do on its upstream is up to the provider, so prefer narrowly scoped keys.

Sandboxes must reach the gateway: the example Kubernetes NetworkPolicy allows the host pod on 8090. Docker sandboxes reach a host running Kaeno at `host.docker.internal`, so locally set `KAENO_EGRESS_URL=http://host.docker.internal:8090`. Microsandbox sandboxes don't have a route to the host yet.

## Boundaries

A boundary is code that holds credentials or decides authority, so workers never have to. It declares a description, the secrets and upstreams it uses, and up to three functions:

- `decide(action, context)` returns `allow`, `deny` or `escalate`, and can look at the whole request, such as a mail's recipients or a pull request's new base.
- `perform(action, context)` carries out an allowed action: HTTP with a credential, or a protocol such as IMAP over a raw connection.
- `readDelivery(delivery, context)` turns an inbound delivery into events with an actor. The host, not the boundary, turns the actor into authority from the owner's identities.

A boundary is an ES module whose default export receives helpers (`forwardHttp`, `allowMethods`, `parseHttpInput`, `z`, `BoundaryViolation`):

```js
export default ({ forwardHttp, allowMethods }) => ({
  description:
    "Reads the owner's Zotero library. GET $KAENO_EGRESS_URL/zotero/http/items/top?q=<text> searches it; ...",
  secrets: ["zotero"],
  upstreams: ["https://api.zotero.org/users/1234567"],
  decide: allowMethods(["GET"]),
  perform: forwardHttp({
    upstream: "https://api.zotero.org/users/1234567",
    buildHeaders: (context) => ({
      "zotero-api-key": context.readSecret("zotero"),
      "zotero-api-version": "3",
    }),
  }),
});
```

The owner manages boundaries, secrets and identities through the API:

```sh
curl -X PUT localhost:8080/v1/boundaries/zotero -H "authorization: Bearer $KAENO_TOKEN" --data-binary @zotero.mjs
curl -X PUT localhost:8080/v1/secrets/zotero -H "authorization: Bearer $KAENO_TOKEN" -d '{"value":"..."}'
curl -X PUT localhost:8080/v1/identities -H "authorization: Bearer $KAENO_TOKEN" -d '{"owner":["github:1234"],"trusted":[]}'
```

`GET /v1/boundaries` lists names and content hashes, `GET /v1/secrets` lists names only, and `DELETE` removes either.

Kaeno can write boundaries too, but only the owner can make one run. A worker proposes a version with `PUT $KAENO_EGRESS_URL/proposals/<name>`. The host loads it in isolation (and refuses it if it doesn't load or asks for any access while loading), stores it as pending under its hash, and keeps running the approved version. `GET $KAENO_EGRESS_URL/proposals/<name>` shows a worker the approved and pending source, so it can change an existing boundary. The owner reviews and decides through the API:

```sh
curl localhost:8080/v1/proposals/zotero -H "authorization: Bearer $KAENO_TOKEN"
curl -X POST localhost:8080/v1/proposals/zotero/approve -H "authorization: Bearer $KAENO_TOKEN" -d '{"hash":"..."}'
```

The review lists what changes against the approved version (secrets, upstreams and functions added or removed, and whether the description changed), the declared secrets the owner hasn't set yet, and a unified diff of the code. Approval names the hash, so it fails if the proposal was replaced after the review. `GET /v1/proposals` lists pending proposals and `DELETE /v1/proposals/:name` rejects one. A boundary only ever runs with the declaration it reported when it loaded, the one the review showed; code that reports a second one is stopped.

The description is how workers learn about a boundary: `curl "$KAENO_EGRESS_URL/"` lists each boundary with it, so it says what the boundary offers and how to call it, the way a skill would. It is part of the code the owner approves. Workers call boundaries through the egress gateway: `$KAENO_EGRESS_URL/<name>/http/<path>` with any method for HTTP, and `POST $KAENO_EGRESS_URL/<name>/<operation>` with a JSON input for anything else. A refused call answers `403` with `verdict` (`deny` or `escalate`) and a reason. Secret values are replaced with `[redacted]` in outputs.

Each boundary version runs in its own Node.js process under the permission model, with no network, no file access beyond its own code, no child processes and an empty environment. It reaches the outside world only through the host, which allows only its declared secrets and the origins of its declared upstreams, and stops it if a call takes longer than two minutes. Its in-memory `context.state` lasts as long as that process, and `context.rotateSecret` can replace its own declared secrets, for example an OAuth refresh token. Node.js 24's permission model doesn't restrict network access, which is why Kaeno needs 26.

## Kaeno's own skills

Skills that depend on Kaeno itself, such as its egress endpoints, live in this repository's `skills/` directory and ship in the image, so they always match the running code. Kaeno always loads them as the `kaeno` skill source; no configuration is needed, and `skills` selectors in the owner configuration apply to them like any other source. General skills belong in shared skill repositories instead.

`kaeno:egress` is for the router only: it explains egress endpoints to the owner and turns a worker's report of a missing service into the exact `PUT /v1/egress/<name>` request, with the blanks marked. Workers learn how to call endpoints from their prompt.

`kaeno:boundaries` teaches workers to write a boundary, propose it, and tell the owner which secrets it needs. `kaeno:egress` also walks the owner through reviewing and approving a proposal.

`kaeno:github` works on repositories as the bot account through the `github` and `github-git` endpoints: plain `git` for clone, fetch and push, and the REST API for pull requests and CI. See [GitHub](docs/github.md).

## Owner-configured MCP tools

Set `KAENO_MCP_CONFIG` to an owner-controlled config; Kaeno discovers the allowlisted
tools at startup. [Setup, security boundaries and phase-1 limitations](docs/mcp.md)
cover host Streamable HTTP tools (`none`/header-file authentication) and code-declared WORK MCP
servers that run inside each sandbox, like Browser. OAuth is not implemented.
