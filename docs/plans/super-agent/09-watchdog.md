# Assessment 9 — independent infrastructure and progress Watchdog

Status: partially implemented, conservative observation and fenced opt-in controls. See [implementation status](../../watchdog.md) for verified coverage and missing mechanisms. Baseline: `d4043e8`. Read [README.md](README.md). This design is inferred from article section 6, not copied from an implemented public prototype watchdog.

## Article-derived requirements

The article calls for an external Control Loop, driven by scheduled messages, able to distinguish process liveness from substantive progress, investigate anomalies, recover infrastructure failures, recheck transient failures and explain incidents to maintainers. It also suggests adjusting prompts/trigger policies while the system runs.

The architectural consequence is important: **a routine or worker in Kaeno cannot be its own independent watchdog**. If its host, model budget, queue or state recovery is broken, that watchdog is broken too. Build a separately deployed supervisor with a durable incident history and narrow control authority. Use deterministic checks for common failures and an LLM only when semantic judgment is needed.

Goal: detect “alive but going nowhere,” then take the least disruptive authorized action without reviving stopped work, replaying uncertain effects or deleting retained workspaces.

## Grounding: do not duplicate current supervision

Read:

- `src/core/work/task.ts`: `superviseWork`, five-second environment checks, `watchWork`, final reports and cleanup failures.
- `src/core/application/kaeno.ts`: recovery gates, retries and startup/periodic environment reconciliation.
- `src/core/router/{engine,model}.ts`: undecided input handling, system-wake limit, Assignment lifecycle, ticket closing, `stopTicket` and retention.
- `src/core/outbox/outbox.ts`: send retries and terminal failure receipts.
- `src/extensions/routines/routines.ts`: timeout/scheduling; not an independent execution location.
- `src/channels/api/{api,ports}.ts`, `src/host/main.ts`, storage/recovery modules.
- `src/extensions/kubernetes/{client,extension,cluster.yaml}` and `docs/kubernetes.md`: actual pod/PVC identity, reservations and retained storage rules.
- `test/integration/{work-lifecycle,routing,startup,kubernetes,ticket-workspaces-restart,tool-authority}.test.ts`.

Already present: model retries, confirmed sandbox-loss failure, durable restart, orphan cleanup, routine deadlines and loop backstops. Watchdog should observe their outcomes and intervene only when those controllers fail to converge. It must not become a competing pod reaper or ticket-state writer.

## Usage first

1. Every 30 seconds a deterministic supervisor checks main-host readiness, heartbeat and critical queues.
2. A long-running worker is alive. Its last useful artifact/test evidence is old and its recent tool outcomes repeat. The supervisor opens incident `i42` and schedules a semantic assessment.
3. Watchdog reads bounded evidence and reports: “Likely stalled: same failing build retried six times, no code/test progress; not waiting for the owner.” It sends one bounded diagnostic nudge, if configured.
4. If the worker converges, incident resolves silently or with a concise useful conclusion. If not, it escalates; narrowly approved recovery may stop a specific managed job or interrupt an Assignment while retaining its ticket/workspace.
5. Maintainer asks “Why did ticket k8 stop progressing?” The watchdog answers from its own incident record, actions and citations even if the main host is unavailable.
6. Main host fails startup recovery. The Watchdog reads safe status/log evidence, recognizes an incompatible binding error, and asks for repair rather than restarting indefinitely or editing SQLite.

Proposed operator surface: authenticated incident list/detail and a watchdog conversation/API for explanations. The main router can link incidents when healthy; an independent configured operations sink carries critical notices if it is not.

## Alternatives and synthesis

| Shape                                                                                       | Depth/failure domain                                                                     | Decision                                                                   |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Existing routine on main Kaeno                                                              | Simple reuse but shares every failure and permission boundary                            | Reject as the watchdog. Useful only as an additional scheduled diagnostic. |
| Kubernetes liveness probes + metrics alerts                                                 | Excellent deterministic infrastructure supervision, no goal/progress judgment            | Keep as the fast path, not the complete design.                            |
| Separate supervisor service with deterministic scan + durable LLM session + fenced commands | Small evidence/control API hides state races, intervention policy and incident lifecycle | Choose.                                                                    |

**Synthesis:** combine existing infrastructure probes with the separate service. Reuse pi-durable Harness/session/tool primitives directly where appropriate; do not open another full owner router/work orchestration just to run periodic diagnosis. Separate process/store/model configuration is mandatory; separate node placement is a deployment option to reduce correlated failures.

## Components and ownership

Proposed modules (all inside existing allowed layers):

- `src/core/supervision/`: main-host typed snapshots, incident-independent execution revision/fencing, checked administrative commands. It never knows Kubernetes API or LLM prompts.
- `src/channels/supervision/`: machine-to-machine read/control HTTP adapter with a dedicated scoped credential, body limits and audit metadata.
- `src/extensions/watchdog/`: independently instantiated incident store, deterministic detector, assessment tools/session and action policy. It does not import private core internals or write main state directly.
- `src/host/watchdog.ts`: separate service entry point/composition. Own persistent SQLite file/PVC, provider credentials, budget, timer and optional Kubernetes read/restart adapter.
- Main `src/host/main.ts` exports the safe supervision channel after recovery checks; startup failures are observable through an infrastructure status/log path even if normal endpoints never start.

Main state writers remain unchanged: Engine changes tickets, WORK controls execution, job service stops jobs, backend reconciler handles resource cleanup. The watchdog records incidents and **requests** operations through these owners.

## Read and control contracts

```ts
type WorkSnapshot = {
  ticket: string;
  assignment: number;
  executionRevision: number;
  status: string;
  waitingOn?: "owner" | "children" | "job" | "provider" | "capacity";
  deadline?: number;
  lastInputAt: number;
  lastInferenceAt?: number;
  lastUsefulEvidenceAt?: number;
  evidenceCursor: string;
  jobs: JobSummary[];
  children: ChildSummary[];
};
type Assessment = {
  verdict: "healthy" | "waiting" | "stalled" | "drifting" | "unknown";
  evidence: { ref: string; observation: string }[];
  explanation: string;
  suggestedAction:
    "none" | "nudge" | "stop-job" | "interrupt-assignment" | "escalate";
};
type ControlRequest = {
  operationId: string;
  target: { ticket: string; assignment: number; expectedRevision: number };
  action:
    | { kind: "nudge"; diagnostic: string }
    | { kind: "stop-job"; job: string }
    | { kind: "interrupt-assignment"; preserveWorkspace: true };
  incident: string;
};
```

These are sketches; `JobSummary` and `ChildSummary` must be bounded typed views, not generic object dumps. Read methods: `health()`, `listActive(cursor)`, `readWork(target)`, `readEvidence(target, cursor)`. Controls expose exactly the union above. Do not expose raw harness transactions, generic shell, arbitrary HTTP, file edits or owner API bearer credentials to the watchdog model.

Add a monotonic `executionRevision` to authoritative state, incremented for relevant owner input, Assignment changes, reports, cancellation and intervention admission. It is not derived from current array length. Heartbeats/observational polling do not increment it. The evidence snapshot also includes a stable history/entry watermark, so assessments cite an actual observed interval.

`applyControl` resolves idempotency first, compares target Assignment/revision in the same transaction as admitting a durable action, and returns `accepted`, `stale`, `not-authorized` or the previous operation result. A stale assessment cannot nudge/stop a replacement worker. Owner stop always wins. A completion already admitted under that operation ID returns its receipt rather than failing a new revision check on retry.

## What progress means

Do not use tokens emitted, log volume or a self-reported “making progress” heartbeat as proof. Distinguish:

- **Liveness:** host/inference/process/API can respond.
- **Activity:** tools/inferences/output continue.
- **Progress evidence:** a new reproduction, reduced failing tests, inspected hypothesis, code/artifact revision, completed dependency or useful decision.
- **Legitimate waiting:** an unanswered owner question, bounded long command, upstream outage/backoff, unavailable capacity, or children making progress.

Expose evidence by reference with minimal metadata: tool name/outcome/duration, repeated-error fingerprint, artifact revision, test result summary, report, owner goal and current checkpoint. Worker reports are evidence claims, not trusted conclusions. Output timestamps/bytes alone distinguish silence from activity, not useful progress. No response-body/secret dumps.

Start with rule-based signals (configurable defaults):

- Main heartbeat absent for several scan intervals, corroborated by readiness/control endpoint failure.
- Outbox/dispatch backlog age exceeds its retry envelope.
- No inference/checkpoint movement beyond the provider/tool timeout plus grace.
- Repeated equivalent tool failure fingerprints with no new artifact/hypothesis evidence.
- A deadline exceeded or runnable ticket stuck queued despite available capacity.

For semantic judgment, compare at least two evidence windows against the task goal, constraints and dependencies. Require citations and an `unknown` option. Use active work's elapsed eligible time, excluding legitimate waits, rather than a single global “ten minutes without a report” threshold. Default semantic assessment cadence could be every five minutes for suspicious active work; avoid one LLM call per healthy ticket per poll.

## Incident state machine and intervention policy

Incident key: target + symptom class + execution generation. Keep `firstSeen`, last observation, evidence watermark, assessment revisions, action receipts, next check time and resolution reason.

```text
suspected → assessing → observing-after-action → resolved
                   ↘ needs-owner
infrastructure-unreachable → recheck/backoff → resolved or needs-owner
```

Duplicate scans coalesce into the same incident. One active assessment/action per incident. Time-based lease takeover includes a fencing generation in the watchdog store; a resumed older assessor cannot execute after a newer one took over. Limit concurrent assessments globally, with infrastructure outage coalescing so 100 affected workers do not generate 100 identical provider incidents.

Default authority is **observe + alert**. Enable interventions through owner-controlled watchdog policy, separate from plan 03's event rules:

1. `nudge`: one diagnostic/status request per episode, explicitly not a new goal or permission. No task-scope expansion.
2. `stop-job`: only the exact managed job, when deadline/loop evidence meets configured policy. Requires plan 06's checked cancellation API. Uncertain external effects remain uncertain.
3. `interrupt-assignment`: explicitly stops the current execution/children/jobs while keeping ticket and retained workspace. It is not `stopTicket`, which ends the ticket and makes its workspace eligible for deletion. Build this native operation and prove retention before allowing it.
4. `restart-host`: optional deterministic infrastructure action, not a model's arbitrary command. Only after corroborated host failure, cooldown and a bounded restart budget. If normal graceful stop fails, mark in-flight effects uncertain. No claims of transparent safe command replay.
5. `escalate`: provide evidence, proposed next action and known uncertainties. Do not keep escalating the same unchanged incident every poll.

Do not automatically restart an interrupted Assignment's arbitrary work in v1. Owner or an explicitly configured bounded recovery policy can request a new Assignment after quiescence and effect reconciliation. A failed stop cannot free the old holder or run two writers on the same PVC. Plan 06 liveness and backend holder fencing remain authoritative.

## Independence, infrastructure and security

- Run as a separate Deployment/process with its own data volume and model budget; do not schedule it as main WORK or charge it against main worker slots.
- Use a dedicated supervision token with read and individually enabled intervention scopes. It is not `KAENO_TOKEN`; main owner API access would grant too much authority. Store/rotate credentials outside prompts and tool outputs.
- Kubernetes identity gets narrowly scoped read access to main-owned workload status and safe selected logs. Optional restart capability is separately granted against the specific host Deployment; no `secrets`, arbitrary pods/exec or namespace administration. Audit exact verbs/resourceNames before live enablement.
- The watchdog has no worker GitHub App token, owner memory corpus, native extension loader or direct main SQLite write access. A signed control request does not become an owner Trigger.
- Protect against prompt injection in logs/repository output: model emits a typed recommendation; deterministic policy and latest-state fences authorize actual action. LLM confidence alone is not a grant.
- Read/log APIs redact credentials and limit bodies at collection. The watchdog stores only needed evidence/excerpts and source IDs; it is a separate sensitive-data retention surface.
- A compromised main host can lie in its API. Independent infrastructure probes improve diagnosis but this is not an intrusion-detection/security recovery system. Do not grant root access to “repair” an adversarial host.

## Prompts/rule repair and natural-language maintenance

The article suggests the Watchdog can adjust prompts/trigger rules. Implement this as **proposed, versioned maintenance changes**, not unrestricted self-modification:

- Maintainer asks a diagnostic question; watchdog reads incidents/evidence and explains causal hypotheses with uncertainty.
- It may propose an exact prompt or rule revision with expected current version, diff, rollback and affected tasks.
- Owner approves through an authenticated maintenance interface. Apply using the existing authority owner (plan 03 for rules; an owner-controlled versioned prompt configuration if/when introduced).
- Never write agent-source repositories, install native code, relax permissions or deploy automatically from an incident model response.

Read-only explanation is v1; versioned maintenance proposals are a later phase. This covers the article's intent without turning the control loop into an unbounded superuser.

## Outages, retry and crash behavior

- Persist next check/incident/action before network effects. Replaying the same operation ID converges on one admitted main action.
- Crash after action accepted but before receipt: query/retry that ID, not a new restart/nudge. Pending controls survive both services restarting.
- Main API down: recheck with bounded exponential backoff and jitter; corroborate via infrastructure. Keep observing indefinitely if configured, but cap disruptive actions per interval and open the circuit after repeated failed recovery.
- Incompatible saved definitions/recovery failures: classify as configuration intervention required; do not bypass fail-closed recovery, reset databases or switch backends.
- Shared provider outage: use a separate provider/model if configured; deterministic health escalation still functions if the watchdog's model is unavailable. Budget exhaustion degrades to observation, not blind repair.
- Watchdog down: independent platform probes restart/alert for it. No recursive “watchdog of watchdog” agent requirement.
- If router delivery is unavailable, operations sink sends one incident notification with its own durable receipt. Reconcile duplicate delivery after restart; don't rely on the broken router to report its own outage.

## Implementation sequence

1. Add coherent main snapshots, explicit wait reasons and execution revisions, with no interventions. Version the wire contract and sanitize evidence.
2. Build separately executable watchdog host/store and deterministic detector. Add incident coalescing, cooldown and independent notification.
3. Add durable read-only semantic assessment session with bounded evidence tools and citation schema. Run observe-only against recorded normal/stalled traces.
4. Add idempotent/fenced nudge and managed-job-stop APIs. Enable only on opt-in test targets.
5. Implement preserve-workspace Assignment interruption, with confirmed quiescence/holder fencing. Keep automatic restart off until staging proves it safe.
6. Add optional restricted infrastructure restart adapter, maintenance explanations and later approved revision proposals.
7. Document deployment identity, separate storage/budget, operational limits and explicitly authorized rollout steps. No live cluster mutation during coding.

## Verification and acceptance

- Healthy long tests, pending owner questions, children making progress, provider backoff and capacity waits do not get classified as stalled solely by elapsed time.
- Repetitive high-output/no-progress and goal-drift traces are flagged with citations. Unknown/missing evidence abstains rather than inventing a cause.
- Owner correction/stop, new Assignment or resolved incident between assessment and action makes the action stale. Duplicate operation after a lost response returns the same receipt.
- Two watchdog instances/lease takeover cannot double-nudge or restart. Old assessment generations cannot execute.
- Main host killed/wedged: watchdog remains running, observes via independent probes and reaches operations sink. Kill watchdog separately: main continues unchanged.
- Provider outage across many tickets becomes one shared incident; retry/backoff and model budgets remain bounded.
- Interrupting an Assignment cancels descendants/jobs, retains ticket/PVC and never starts a second writer. No call to end-ticket/delete-workspace is used as a substitute.
- Prompt-injected logs cannot request arbitrary shell, policy approval, credential reads, SQLite edits or task-scope expansion.
- Reopen both stores at each action/receipt boundary. Restore from backups and verify incidents do not reapply historical controls.
- Run `npm run verify`. Staging game day: real long-running job, deliberately repeating failed command, provider outage, main-host crash and invalid-recovery configuration. Record detection latency, false-positive rate, intervention outcomes and operator notification volume.

A useful initial success target is detection within two scan windows for corroborated host outages, with **zero destructive false interventions** on the normal/waiting trace suite. Semantic progress targets require a labeled evaluation corpus and human review; passing schema tests is not proof of diagnostic accuracy.

## Tradeoffs and open questions

We accept separate deployment/credentials and API work to gain actual failure-domain independence. We accept conservative escalation instead of unbounded self-repair. Should the watchdog share the main model provider? Default separate budget and configurable fallback; a second provider is recommended for correlated-outage resilience, not assumed. What recovery actions does the owner authorize unattended? Default nudge/observe only; assignment interruption and host restart require explicit policy. Live prompt/rule changes stay owner-approved until there is evidence a narrower automatic maintenance action is safe.
