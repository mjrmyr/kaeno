# iCloud feasibility gate: standalone operator probe

**First deliverable only. Gate CLOSED pending an explicitly authorized live host
probe and operator validation.** No Apple account was accessed during implementation.
Synthetic protocol tests are not evidence of Apple compatibility. Do not proceed to
remaining phase 1 ingestion, persistence, tools or scheduling until actual reads succeed.

## Read-only stopping point

Per the owner’s latest instruction, stop at this read-only deliverable. Publication
does not authorize a live probe or further implementation. Owner review and separate
live-host authorization are required; even a later successful feasibility run is not
automatic permission to build approval, send, calendar-write or delegation stages.

## Authentication grounding

The current official Apple pages were read during implementation:

- [iCloud Mail server settings](https://support.apple.com/en-us/102525):
  `imap.mail.me.com`, SSL required, port 993, and an app-specific password.
  Apple notes the username may be the local part or full iCloud Mail address.
- [App-specific passwords](https://support.apple.com/en-us/102654): two-factor
  authentication is required to generate/use these passwords. Revocation or changing
  the primary account password invalidates app passwords. Apple also describes account
  authorization for supported third-party apps; this probe does not implement that flow.

Never provide a primary Apple Account password, 2FA code, browser session or cookie.
Do not weaken account security settings. Actual IMAP authentication and **CalDAV
compatibility, discovery, shard behavior and privileges remain unverified** for Apple
and the selected account. The fixed CalDAV starting point is an interoperability
hypothesis, not a provider compatibility claim established by these Apple Mail docs.
App-specific passwords are **not provider-issued read-only credentials**. This program's
restricted protocol surface enforces read-only access; native host code is trusted.
Modern Apple Reminders is explicitly **unsupported**, not a CalDAV task fallback.

## Authorized host invocation only

Do not put real credentials in WORK, a model message, command line, environment,
repository, test fixture or shell history. An operator provisions an absolute file path
on the trusted host, with protected parent directories, owned by the process uid and
mode **0600**. The final component must not be a symlink; the file must be regular and
at most 4096 bytes. JSON has exactly `user` and `pass` string fields; `pass` is the
app-specific password. Provision its contents out of band using your secret manager,
not a shell command containing the password. This script reads that reference directly;
no host configuration or tool registration is installed.

After separate owner authorization, on the host (not WORK):

```sh
node scripts/icloud-feasibility.ts --opt-in \
  --secret-file /run/operator-secrets/icloud-feasibility.json \
  --mailbox INBOX --uid 123 --max-bytes 4096 \
  --calendar https://p01-caldav.icloud.com/OPERATOR_SELECTED_COLLECTION/ \
  --start 20260101T000000Z --end 20260102T000000Z
```

The UID, mailbox, calendar URL and interval above are placeholders. Select an existing
message and existing calendar using a separately trusted client; discovery identifiers
are deliberately not printed. The selected calendar must match a discovered calendar.
Explicit `--opt-in` must be first; all flags are required. There is no direct password
or credential environment option. `--max-bytes` is 1–65536; UID is 1–4294967295;
mailbox is at most 256 characters without CR/LF/NUL. UTC dates use exact
`YYYYMMDDTHHMMSSZ`, increasing, at most 31 days apart. Choose a narrow interval.

Do not enable debug/wire logging, wrap the invocation in credential-printing tooling,
or redirect personal source data to a model. The probe emits only fixed sanitized
summary fields, never source identifiers, URLs, bodies or provider error messages.
Configuration/secret errors are generic; provider failures report missing coverage and
produce a nonzero exit (as does a partial Calendar result or absent selected UID). A successful exit is **not** an automatically opened gate.
Revoke/rotate the app password after the experiment; secret provisioning, storage
security, encryption, backups and deletion remain operator responsibilities.

## Protocol and resource boundaries

- Mail: maintained ImapFlow, fixed verified TLS `imap.mail.me.com:993`, explicit
  read-only `EXAMINE` and selected UID `BODY.PEEK` partial read. No SMTP, STORE,
  APPEND, MOVE, EXPUNGE or flag changes. Content is discarded, not parsed or persisted.
- Calendar: only PROPFIND for principal, home and calendar collection discovery,
  then one REPORT for the selected interval. No PUT/DELETE/POST or invitation responses.
  Only HTTPS `caldav.icloud.com` or exact two-digit `pNN-caldav.icloud.com` shards
  are allowed, with no userinfo, nondefault ports, queries or fragments. Every discovered
  request target is validated; credentials never cross this allowlist. Redirects are rejected.
- DNS must resolve exclusively to public unicast addresses; the approved destination
  is pinned into socket lookup while normal hostname certificate verification remains
  enabled. Fresh requests revalidate DNS. Private, reserved, mapped and mixed public/private
  results are rejected. DNS has a 5-second budget; DAV requests have a 10-second inactivity
  timeout and one 45-second abort budget across the four requests. Mail has a
  15-second total deadline, 5-second connect/greeting/socket timeouts, an 8192-byte
  line limit, 2048 response tokens, and a literal cap equal to the selected byte bound
  (response framing gets a further 16384 bytes). Auto-idle, compression and auto-enable
  are disabled; the connection is closed without mailbox-closing commands.
- DAV XML is at most 1 MiB/response, depth 32, 256 response rows, and 32 calendars
  (plus one home row). DTD/entity declarations are rejected and entity processing disabled.
  XML response parsing and collection counts are bounded. REPORT returns raw resource
  counts only; it does not expand recurrence, interpret scheduling, or claim availability.

Mail and Calendar fail independently. Coverage is **selected UID bytes / selected calendar
interval only**, never full sync or Inbox+Sent follow-through coverage. A missing UID,
read failure, unknown privileges, inaccessible calendar or partial DAV result must not be
interpreted as empty/free. Privilege fields describe observed discovery properties only;
absence is not a credential scope guarantee. No bodies, resource identities, ETags,
credentials, source/cache/checkpoint tables or transcripts are retained by the probe.

## Gate evidence and omissions

Before opening the gate, the authorized operator must validate selected source results
against a trusted client, inspect read-only behavior (including unchanged unread state
without preparing it by a write), and record a sanitized capability/privilege/coverage
assessment for the actual account. The summary intentionally does not export content
for this comparison. Keep personal comparison details host-side. Synthetic tests cannot
prove account state remained unchanged on Apple. No deployment, permission changes,
account mutations, full phase 1 result or phases 2/3 are delivered here.

## Verification and dependency impact

Local synthetic tests cover the protocol and hostile-input boundaries, not Apple.
`npm run verify` is the repository verification command. `npm audit` was compared
with the unmodified base lockfile: both report 7 findings (4 moderate, 1 high,
2 critical), with **no newly introduced vulnerable packages** in this slice. Existing
critical findings include Vitest/tinypool; the high finding is body-parser. No unrelated
forced dependency upgrades are included. Re-run audit in the merge environment.

## Merge order and harness boundary

Feasibility is independent and can merge separately from harness PR **#91**. Later
phase 1 slices wait for live success. Phase 2 must integrate the actual stable delivery
identity/causal-reply contracts before outbound effects. Phase 3 must wait for actual
typed provider-effect/reservation and standing-rule/Mandate contracts, not proposed
module names. Parent inspection of harness `6904f87` found `admission/model.ts` effects
`publishProposal` and `notify` still GitHub-shaped despite generic resource namespaces:
**never smuggle iCloud sends into `publishProposal`**. Coordinate those later contracts
with #91 rather than inventing a parallel authority, rule, reservation or receipt engine.
