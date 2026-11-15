# Assessment 6 — managed background commands inside workers

Status: implemented for local Linux subprocess/remote-protocol verification; staging backend smoke pending. See [managed commands](../../managed-commands.md). Host intent, daemon generation/immutable IDs, owned command tools, completion-answer fencing and WORK cancellation/liveness are implemented. V1 deliberately retains a bounded in-memory output ring rather than a full-output disk spill, so evicted output is not retrievable. No claim of exactly-once arbitrary shell effects, protected executor isolation, or live Kubernetes/model smoke. Baseline: `d4043e8`. Read [README.md](README.md). This is finer-grained execution concurrency, not another router or another subagent system.

## Problem and intended interaction

Today the router can converse while workers run, and workers can start child WORK asynchronously. But an ordinary worker `bash` call waits for `env.exec` to finish. Streaming output, parallel tool calls and JavaScript `async` do not release that worker's ReAct loop.

Target interaction:

```text
worker: command_start("npm test", label="regression suite")
tool:   { job: "j…", state: "running" }     // no wait for test exit
owner:  "Don't run the integration suite; just unit tests."
worker: command_stop("j…")                 // processed while tests still run
worker: command_start("npm run test:unit")
event:  <command-completed job="j…" …>     // later, exact owned completion
worker: inspect bounded output, continue or report
```

The worker can reason, read files and receive steering while a managed process runs. Only one model inference runs for a worker at a time. Completion and owner input queue for the next inference step; no simultaneous LLMs mutate the same worker conversation.

## Grounding

Read:

- `src/extensions/execution/{remote-env,envd,dispatch,codec,results}.ts`, `src/host/envd.ts`: current NDJSON RPC, cancellation-on-disconnect and execution server.
- Installed pi-durable `dist/tools/bash.js`, tool/task/ownership/submission declarations, and the corresponding public package documentation before modifying dependency behavior. `bash` currently awaits `env.exec`; do not patch `node_modules`.
- `src/core/work/{task,commands,model,plan}.ts`: `watchWork`, children/reply liveness, final report detection, `freeEnvironment`, suspend/release and abort.
- `src/extensions/execution/sandbox-work-environment.ts` and backend lifecycles. Ticket PVCs preserve files, **not running processes**.
- `src/core/router/engine.ts`: steering after initial briefing, Assignment launch/end/report.
- `test/integration/{work-lifecycle,work-progress,work-contracts,ticket-workspaces-restart}.test.ts`, remote environment tests.

Upstream prototype `src/executor/background.ts` waits for owned shell jobs/subagents before calling work finished and stops their lifecycle with the Assignment. Its main lesson is ownership and finalization, not specific job-registry APIs.

## Alternatives and synthesis

| Shape                                                         | Interface depth and failure behavior                                                      | Decision                                              |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Shell `&`, PID files and model polling                        | Exposes process ownership/output/cancellation/recovery to every worker prompt             | Reject. No reliable completion or liveness semantics. |
| Run every long command in a child agent                       | Hides command running but exposes extra contexts, slots, delegation and file coordination | Keep for genuine subtasks, not command execution.     |
| Managed jobs with daemon execution ledger + durable host task | Small start/read/stop surface hides process lifecycle, event delivery and recovery        | Choose.                                               |

Keep synchronous `bash` for short operations. Add explicit background tools rather than silently changing every existing tool's meaning or forcing a global pi-durable fork. A later dependency-level general asynchronous-tool primitive is possible, but this handoff must work through supported extension/task APIs first.

## Usage and proposed contracts

```ts
type JobId = string;
type JobIdentity = {
  id: JobId;
  workId: number;
  conversationId: number;
  environmentIncarnation: string;
};
type JobStatus =
  | { state: "accepted" | "running" | "stopping"; startedAt?: number }
  | { state: "exited"; exitCode: number; finishedAt: number }
  | { state: "cancelled"; finishedAt: number }
  | { state: "lost" | "uncertain"; reason: string; finishedAt: number };
interface ManagedCommands {
  start(identity: JobIdentity, spec: CommandSpec): Promise<JobStatus>;
  inspect(identity: JobIdentity): Promise<JobSnapshot>;
  output(identity: JobIdentity, cursor?: string): Promise<OutputPage>;
  stop(identity: JobIdentity): Promise<JobStatus>;
}
```

`CommandSpec` includes command, working directory, label, deadline and output-retention policy; freeze it at admission. `JobSnapshot` includes status, bounded output tail, output cursor, timestamps and independently meaningful heartbeat/process state. The job ID identifies an immutable spec: reuse with a different spec is an error, never a second spawn.

Tools: `command_start`, `command_status`, `command_output`, `command_stop`. Start returns after a durable host intent and daemon acceptance, not after the command exits. Network connection/acceptance has a short bounded timeout and a clear “acceptance uncertain, inspect job ID” outcome. Stop requests termination and returns promptly; final cancellation arrives as an event. Status never blocks waiting for exit. No worker/model-selected filesystem path for the daemon ledger.

Only workers with an execution environment receive these tools. Calls resolve the current live WORK/Assignment and environment identity from trusted bindings, not tool parameters. Workers may inspect/stop only their own jobs; the owner and watchdog use separate checked administrative operations.

## Ownership and module shape

- New `src/extensions/jobs/` owns durable host job intent/state, command tools and completion dispatch task, using pi-durable documents/tasks. It does not write tickets or WORK checkpoints.
- `src/extensions/execution/` owns the private daemon protocol and implements the managed command transport. Reuse current token authentication and validated dispatch boundaries; never grant arbitrary daemon methods.
- Daemon-side job runner owns spawn, process groups, output files and terminal records. It does not run agent sessions or use model credentials.
- WORK owns whether an Assignment may finalize/suspend. Add one consumer-owned `WorkActivity` port (provided by jobs at composition) to ask for pending managed activity, admit cancellation, and observe quiescence. Do not infer liveness by scanning every background task indiscriminately: outbox/housekeeping tasks must not keep a worker alive.

Proposed WORK-facing shape:

```ts
interface WorkActivity {
  pending(tx: Tx, workId: TaskId): Promise<boolean>;
  cancel(tx: Tx, workId: TaskId, reason: string): Promise<void>;
}
```

These are proposed core-owned types. Host/application composition injects the implementation. `cancel` records durable cancellation intents in the caller transaction; it does not do network I/O before commit. The jobs feature waits/retries until tasks and processes settle through its normal task phases. Existing child WORK ownership remains separate; finalization waits for **both** child work and managed jobs/completions.

## Lifecycle and recovery protocol

### Start

1. Tool invocation obtains stable job ID from its durable invocation identity/memo. Host commits immutable intent, ownership, deadline and a background execution task.
2. The task sends daemon `start(job ID, frozen spec, environment incarnation)`. The daemon serializes operations per ID and durably records accepted intent before spawn.
3. Repeat `start` within the same daemon generation returns the same job, never respawns. The ledger has a spec hash and incarnation marker. A new daemon boot must generate a new incarnation and refuse old-generation start requests, not reload a mutable workspace file and decide to spawn again.
4. Host records accepted/running state and returns start result. If the response was lost, the host queries the same ID, never allocates another one automatically.

### Execution and output

- Managed jobs are independent of an individual HTTP connection. Unlike current synchronous RPC, disconnecting a poll or stream must not abort a managed process.
- Poll/status can initially replace streaming; completion latency target is a few seconds. An optional long-poll stream is an optimization, not the delivery authority.
- Bound retained inline output; spill full output to a job-owned file under the workspace, with explicit size/rotation safety settings and byte cursors. Read through the authenticated job API, not a model-supplied arbitrary host path.
- Use a process group/session to terminate descendants. On Linux signal TERM, then KILL after a bounded grace period. Check process incarnation, not PID alone. A reused PID must never be killed.
- A small runner process reports terminal state to the live daemon, which maintains authoritative process state for that generation. It may also write a diagnostic terminal record using atomic file replacement. Record schema/version and tolerate partial final writes. In v1, on-disk records writable by the worker are not authoritative evidence of successful exit or permission to adopt/restart a process.

### Completion delivery

1. Host observes terminal daemon record and commits terminal job outcome plus a pending completion event.
2. Submit the bounded outcome to the same worker conversation with stable `requestId=job:<id>:terminal`. This is execution evidence, not owner authority or a router cold-start event.
3. Track completion **consumption**, not merely enqueue success. Until the worker has actually taken the input into a turn, or the Assignment is explicitly cancelled, it remains pending managed activity.
4. After model processing, mark consumed. Replay after a host restart uses the same submission identity and must not create a second model-visible completion.

Implement this against actual pi-durable submission status/history APIs. Prove that consumed/settled semantics match input observation; if the public API cannot expose this, make the required small upstream dependency change explicitly rather than assuming `submit()` means read. A failed/unanswered completion produces a visible failed Assignment or retriable delivery, never a silent early suspend.

### WORK finalization

`watchWork` currently finalizes after an idle conversation with a final answer and no live children. Extend this to include managed activity and pending completions in the same liveness decision. A final-looking sentence while jobs run is not the final ticket report.

- A worker `waiting`/`blocked` report with active jobs must not suspend/delete its execution environment. It may notify the owner, but the Assignment remains responsible for the jobs. Releasing a slot requires stopping/settling jobs, not leaving hidden processes behind.
- Completion with an owner answer already queued is batched/ordered by the existing conversation inbox. Use exact event IDs, not wall-clock ordering claims.
- A stale “tests passed” final answer cannot win a race against a later failed job completion. Require a model turn after all relevant terminal inputs are consumed before final report delivery.
- No detached jobs surviving a finished Assignment in v1. Long-running services live while that Assignment is active and must be stopped before it finishes. A future owner-managed service lifecycle is a separate feature.

### Stop and failures

- Owner stop/cancel ends the Assignment's jobs and children; cancellation is idempotent and does not emit late resumptions into a replacement Assignment.
- Host process restart while `envd` remains alive: query saved job IDs and continue observing. The command may have completed; do not run it again.
- Execution daemon/pod/incarnation restart: old running status is `lost`/`uncertain`, never “safe to replay.” Host-recorded terminal outcomes remain valid, but mutable workspace/runner records cannot confirm an exit. A PID cannot prove continuity across a boot. Fail the Assignment if process identity cannot be established. Adoption from persisted terminal evidence requires a separately protected executor identity and is explicitly outside v1.
- Crash between intent and spawn is inherently ambiguous without an independently durable executor. Conservatively mark uncertain and ask the worker/owner to reconcile external effects. Do not advertise exactly-once arbitrary shell execution.
- Backend four-hour deadlines and sandbox loss still take precedence. Do not recreate a dead pod merely to replay a command.
- If cancellation cannot be confirmed, retain the environment reservation and alert; cleanup reconciles through the existing backend identity checks, not an unrelated process sweeper.

## Shared filesystem and security

Background execution introduces real concurrent filesystem access. The worker must not mutate a checkout while a build/test using it is running unless it intentionally tolerates the race. Tools return active labels/workspace identity; instructions default to “inspect unrelated data or await input; stop/restart tests after code changes.” Do not claim tests validated a later revision: record start revision/worktree fingerprint where feasible, and require fresh verification after edits.

Parallel command limits, deadlines and output limits remain operational safety bounds despite abundant storage. Cluster/GitHub/model credentials stay host-only; per-environment transport credentials retain their existing sandbox boundary. Job ledger files are not trusted merely because they live in a workspace: the existing execution daemon and shell may share a UID, so a different directory or file mode alone is not a security boundary. V1 trusts live daemon state only within its exact boot generation, keeps host-accepted outcomes in durable host state, and treats executor restart as uncertain regardless of workspace files. If stronger executor tamper resistance or cross-daemon adoption is required, design a genuinely separate execution identity/isolation boundary first; do not add root/setuid capabilities, privileged pods or misleading “protected mount” claims as an incidental implementation detail.

## Implementation sequence

1. Build and test daemon managed job state machine with real processes, immutable IDs, explicit boot generations, output pagination and process-group cancellation. Diagnostic disk records are never the recovery authority.
2. Add private remote managed-command protocol and feature negotiation. A backend without support fails capability selection explicitly; it does not fall back to unmanaged shell backgrounding.
3. Add durable jobs extension, tools and interruption reconciliation. Initially validate with direct tool calls before model integration.
4. Integrate WORK liveness/cancellation and exact completion-consumption fencing. Add a real slow process + steering integration test.
5. Add owner inspection API and typed job telemetry for plan 09. Update worker tool defaults/profiles and package recovery definitions deliberately.
6. Document synchronous versus managed commands, filesystem concurrency and uncertain effects. Run live sandbox smoke tests on selected backends.

## Verification and acceptance

- Start a real 10-second process; tool returns well before process exit (set a realistic local acceptance bound such as under one second, excluding environment provisioning).
- Submit owner steering while it runs; assert worker inference occurs before process exit and can stop it. Output streaming alone is not proof.
- Crash/reopen host after acceptance, after command exit and before/after completion submission. Command runs once in an append-only external witness and one terminal completion is consumed.
- Daemon restart/pod loss reports uncertain/lost instead of spawning again. Test PID reuse and forged ledger content.
- Parent end, child cancellation and closed-PR ticket shutdown stop descendant processes without deleting a newer Assignment's workspace.
- Waiting with jobs retains the environment; final-looking answer does not finish early; simultaneous failed completion and owner answer preserve both inputs.
- Completion after stop cannot wake the stopped ticket or contaminate the next Assignment.
- Output is bounded in context, retrievable by cursor, robust to UTF-8 boundaries, and protected from cross-job reads.
- Deadlines, job concurrency and cancellation retries are deterministic with fake clocks where possible; process behavior uses real OS processes.
- Run `npm run verify`. Staging: a real Kubernetes ticket starts a long test, receives an owner correction, cancels/restarts it, survives host restart, and reports verification tied to the correct code revision.

## Tradeoffs and open questions

We accept an explicit command tool alongside short synchronous Bash in exchange for not silently changing all tool behavior. We accept uncertain execution after executor loss rather than replaying side effects. Does v1 need automatic backgrounding after a short timeout? Default no: keep ownership explicit first. Dependency-level generalized async MCP/tool calls may follow this protocol, but do not broaden the initial work to every tool.
