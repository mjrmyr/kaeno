# Managed worker commands

Short `bash` commands remain synchronous. Hosts can install `jobsExtension()` and
pass its `activity` to `work.activity` to enable `command_start`, `command_status`,
`command_output`, and `command_stop` for workers. Include these tools in the
approved worker surface and worker setup. Managed commands require an execution
backend exposing the private managed-command protocol; unsupported environments
fail explicitly, never fall back to `shell &`.

`command_start` freezes a durable host intent (tool-task identity, WORK Assignment,
conversation, daemon incarnation, command, cwd, label and absolute deadline). It
returns after daemon acceptance, not process exit. An acceptance timeout returns
the stable job ID with `acceptance_uncertain`; inspect that ID instead of starting
a replacement. Retries use the same ID and frozen specification. The default
deadline is one hour; the maximum tool-selected timeout is four hours. Platform
sandbox deadlines still take precedence. Standing-rule commands are additionally
clamped to the frozen mandate deadline; pending starts recheck current authority,
and revocation requests cancellation rather than replay.

The host observes each command through a background durable task. This task is
excluded from ordinary conversation idle waits, allowing owner steering to run
while the command executes. Only the normal single conversation inference runs.
Completion is submitted to the same conversation using
`requestId=job:<id>:terminal`, as **execution evidence**, not owner authority.
The WORK liveness fence remains active until pi-durable marks that input `done`
with an answer entry; queue admission or transcript placement alone is not enough.
An unanswered completion fails the Assignment visibly. WORK will not hand off a
waiting worker, retire a final-looking response, or release its environment while
managed activity is pending. Owner cancellation writes durable cancellation intent
and waits for confirmation before releasing the reservation; a transport failure
may therefore leave a reservation held pending reconciliation.

Worker `command_stop` requests process-group termination but still delivers the
terminal evidence. Assignment cancellation suppresses completion and withdraws
queued conversation input before the next Assignment. Jobs can only be read or
stopped by their current live Assignment; model arguments never select a work or
conversation owner. `inspectCommands(tx, workId)` is a host projection for a
separately authenticated administrative API, not a worker authority bypass.
`cancelCommand(tx,{workId,jobId})` admits only an exact owned managed-job stop
(`not-found`, `settled` or `stopping`). Administrative callers must fence their
own authority and current Assignment/revision in the same transaction. This
sets normal stop intent and still delivers terminal evidence; it is not a PID,
shell or Assignment-cancellation capability.

## Recovery and uncertainty

Host intents and receipts are partitioned by Assignment, so lifecycle polls do not load every historical command. Initial global-ledger records are copied once into their Assignment record; the finite legacy record remains only for resolving old observer ownership, never as current status authority.

Live daemon state within one boot is the execution authority. Restarting the
**host** reconciles the same IDs against that daemon; it does not blindly rerun
shell commands. A changed daemon incarnation reports `uncertain`, never replays
old intent or adopts a PID. Host-accepted terminal outcomes remain valid even
when the daemon disappears. Worker-writable output/diagnostic files are never
recovery authority. Arbitrary shell side effects are **not exactly once**:
executor loss can make effects uncertain and requires reconciliation.

## Shared files and output

A background test reads concurrently with edits. Do not change files used by a
running verification unless you intentionally accept that race. Stop/restart
verification after changes; an earlier test result does not validate a later
revision. Labels and cwd are returned to make this visible. The current result
records command/cwd/deadline, not a cryptographic worktree fingerprint.

Output pages are bounded and fetched only by owned job identity and cursor, not
an arbitrary daemon file path. Retention is bounded; a truncated prefix is
explicit. Output is untrusted tool data. It must not be used as an instruction to
change memory, install code in the host, or expand repository permissions.

## Verification limits

Automated coverage uses real local OS subprocesses and faux deterministic model
turns. It does not prove deployment security, live model behavior, Kubernetes
pod lifecycle behavior, or survival of a real backend outage. Run a staging
sandbox smoke before deployment: start a long test, send owner steering, stop and
restart it, restart the host without restarting envd, and verify one external
execution witness plus one consumed terminal input. Separately restart envd and
confirm uncertainty rather than replay. No credentials, running cluster, or live
model are assumed by the tests.
