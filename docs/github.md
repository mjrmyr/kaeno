# GitHub

Kaeno works on GitHub as a regular bot user account, for example `bot-kaeno`. There is no GitHub App and no GitHub tool: workers use plain `git` and the REST API from their sandbox through two [egress endpoints](../README.md#egress-endpoints) that carry the bot's token, guided by the [`kaeno:github` skill](../skills/github/SKILL.md). The companion channel, `src/channels/github`, makes GitHub a [conversation](#conversation-on-github): the owner requests and steers work in issues and reviews, and Kaeno answers there.

## Owner setup

1. Create the bot account and invite it as a collaborator to each repository Kaeno may work on. GitHub's collaborator role decides what it can do there. In an organization you can grant finer roles per repository.
2. Protect each repository's default branch with a ruleset that blocks force pushes and requires changes through pull requests. Nothing in Kaeno stops the bot from pushing anywhere its role allows. On a free personal account, rulesets are enforced only on public repositories.
3. As the bot, create a classic personal access token with the `repo` scope. Fine-grained tokens cannot reach repositories where the bot is only a collaborator on another personal account. The token reaches exactly the repositories the bot was invited to. Without the `workflow` scope, pushes that change `.github/workflows/` are rejected.
4. Add the token as two egress endpoints, one for the REST API and one for Git over HTTPS:

```sh
curl -sS -X PUT "$KAENO_URL/v1/egress/github" \
  -H "authorization: Bearer $KAENO_TOKEN" \
  -d "{\"upstream\":\"https://api.github.com\",\"headers\":{\"Authorization\":\"Bearer $GITHUB_TOKEN\"}}"
curl -sS -X PUT "$KAENO_URL/v1/egress/github-git" \
  -H "authorization: Bearer $KAENO_TOKEN" \
  -d "{\"upstream\":\"https://github.com\",\"headers\":{\"Authorization\":\"Basic $(printf 'bot-kaeno:%s' "$GITHUB_TOKEN" | base64)\"}}"
```

The token lives only in Kaeno's endpoint store. Rotate it by putting both endpoints again; delete them to cut Kaeno off. Workers clone `$KAENO_EGRESS_URL/github-git/<owner>/<repo>.git` and call `$KAENO_EGRESS_URL/github/...`; the gateway adds the token, so sandboxes and repository scripts never see it.

5. For conversations, add a repository webhook and `KAENO_GITHUB_CONFIG` as described in [Conversation on GitHub](#conversation-on-github).

The skill ships with Kaeno and is assigned to the router and workers by default; `skills` selectors in the owner configuration apply to it like any other skill. Git must be installed in the worker image. The provided Dockerfile includes it.

## Boundaries

GitHub and its repository rules decide what the bot can do: which repositories it reaches, where it may push, and whether a force push or default-branch push is rejected. Kaeno does not duplicate those rules in code. The skill tells workers to push `kaeno/` branches, open ready-for-review pull requests, never merge, and leave comments to the router; a mistake there surfaces in GitHub, in review or in CI, not as a security boundary.

The token is the boundary Kaeno keeps: it stays on the host, the gateway adds it only to requests for the configured upstreams and redacts it from responses, and the sandbox's remote URL holds only its own revocable egress address.

The anonymous `github` [definition reader](extensions.md#definition-readers) is separate: `skillRepositories` with `"provider": "github"` read public repositories without credentials. `githubExtension()` installs it.

## Conversation on GitHub

GitHub is a channel like Telegram: the owner requests work in an issue or pull request, steers it in a review, and hears back in the exact discussion. The skill tells workers not to comment on GitHub; they report to the router, which replies there.

1. Generate a webhook secret of at least 32 characters and give it to Kaeno through the owner API. Kaeno keeps it in `kaeno.sqlite`; `GET /v1/webhooks` lists configured sources without their secrets, and `DELETE /v1/webhooks/github` removes it. Until it is set, GitHub deliveries are rejected.

   ```sh
   GITHUB_WEBHOOK_SECRET=$(openssl rand -hex 32)
   curl -sS -X PUT "$KAENO_URL/v1/webhooks/github" \
     -H "authorization: Bearer $KAENO_TOKEN" \
     -d "{\"secret\":\"$GITHUB_WEBHOOK_SECRET\"}"
   ```

   In each repository's **Settings → Webhooks**, add a webhook with payload URL `https://<public host>/hooks/github`, content type `application/json`, and that secret. Use the same secret for every repository. The listener must be reachable from GitHub, for example through Tailscale Funnel.

2. Choose **Let me select individual events** and select **Issues**, **Issue comments**, **Pull requests**, **Pull request reviews**, **Pull request review comments** and **Workflow runs**.
3. Create an owner-controlled file such as `~/.kaeno/github.json` and point `KAENO_GITHUB_CONFIG` at it. It holds no secrets:

   ```json
   {
     "ownerId": 123456,
     "botId": 987654,
     "botLogin": "bot-kaeno",
     "port": 8080
   }
   ```

   `ownerId` is the owner's numeric GitHub user ID and `botId` the bot account's numeric user ID (`https://api.github.com/users/<login>`); `botLogin` is the name the owner mentions.

GitHub delivers to `POST /hooks/github` on `port`. Kaeno serves it on the same listener as `KAENO_WEBHOOKS_CONFIG`, so when both are set their ports must match; the name `github` is reserved there.

Kaeno checks GitHub's `X-Hub-Signature-256` signature and uses `X-GitHub-Delivery` to skip redeliveries. It turns these deliveries into events on the thread `github:<owner>/<repo>#<number>`:

| Delivery                              | Actions                                                                                             | Notes                                                                     |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Pull request                          | opened, reopened, ready for review, converted to draft, pushed to (`synchronize`), closed or merged | Closing or merging ends every ticket's subscription and aborts its run    |
| Issues                                | opened, reopened, closed                                                                            | Closing ends subscriptions                                                |
| Issue comment, review, review comment | created or submitted                                                                                | Full bodies are kept; `recall` reads them in windows                      |
| Workflow run                          | completed, for runs that belong to pull requests                                                    | One system event on every followed pull request, at most once per attempt |

Anything else, including GitHub's `ping`, is acknowledged and ignored.

**Identity.** Authority comes from signed numeric IDs, never logins or prose. Only repositories with the webhook deliver events, and each delivery must carry the secret's signature. The owner's sender and content author must both be the owner's user ID; for a push, the pusher is the author. An owner comment, review or new issue/PR that mentions `@<botLogin>` is an owner request; any owner comment, or owner push, on a thread a ticket follows steers that ticket without a mention. Other owner activity and every other account stay `authority: none` and reach the router as candidates, which it ignores unless a preference asks for them. Completed workflow runs associated with a followed PR wake its tickets as system events; CI for threads nobody follows is dropped. Events by `botId` are echoes and are ignored. Edits and deletions are ignored, so a late edit never replays as a new command.

**Following.** When a sandbox opens a pull request through the `github` endpoint (`POST /repos/<owner>/<repo>/pulls` answered `201`), the egress gateway has the sandbox's ticket follow `github:<base.repo.full_name>#<number>` before it passes the response on, so reviews, comments, CI results and pushes on it wake the ticket without the worker remembering anything. Pull requests the worker reuses or was asked to work on, and issues, it follows itself with `follow_thread`. If the follow fails, the gateway logs it and still answers the sandbox. `unsubscribe_thread` opts out. After someone else pushes to the branch, the worker fetches, integrates and pushes again. The webhook never mutates the worker's workspace.

**Context.** The trigger keeps the full body, inline review commit and diff hunk, and the verified metadata; `recall` reads past 4,000 characters. Repository names are pinned to numeric IDs on first sight: a renamed repository keeps its original thread names, and a pinned name reused by another repository is rejected until migrated by hand.

**Replies.** An owner request carries its exact destination as its route: the issue or PR conversation for comments, reviews and new issues/PRs, or a reply to the root of the inline review discussion. Ticket replies go to the latest owner message the ticket received, so a review comment gets its answer in that review thread; CI and other system events never move it. There is no double-post to other channels.

**Delivery.** Every outbox send has a stable operation ID. The channel saves body and target immutably per ID, lists the destination for a comment by the bot's numeric ID carrying the operation's marker, and only then creates one. Just before creating, it marks the send uncertain; after that, retries and restarts only reconcile and never create again, so a lost response cannot produce a duplicate but may need manual reconciliation (the outbox records the failure). A failure before creation retries normally. Each send revalidates the bot's access to the repository by ID. Run one Kaeno host per database.

## Verification

`npm run verify` clones and pushes with plain Git through the gateway against a real `git http-backend` that requires the bot's credentials, and covers the conversation channel: webhook signatures and identities, thread following, durable reply delivery and reconciliation. A live test with the bot account remains necessary before claiming compatibility with your setup.
