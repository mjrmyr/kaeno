# From literature to a defensible evaluation

**Design revision: 2026-11-24 UTC. Scope: research grounding only; no prototype construction, deployment or pilot execution is part of this task. Status: recommendations and an unrun feasibility-pilot specification.** No hardware, cloud account, budget, measured timing, price quote or experimental result is assumed. This operationalizes the approved outcomes: RQ1 command-to-physical-action latency; RQ2 household lifecycle ICT monetary cost; RQ3 freshness and independently observed physical/digital state error; RQ4 trade-offs. The four measured quantities are latency, cost, freshness and state error; trade-off analysis combines them without inventing a fifth performance score.

The [contrasted gap](gap-and-reading-plan.md#contrasted-gap-and-decision--2026-11-24) and [closest-source rechecks](notes/seed-critical-reading.md#closest-source-rechecks--2026-11-24) distinguish verified findings from inaccessible methods. The proposed contribution is a controlled empirical extension/replication, not the invention of home twins, smart-light actuation or hybrid DTs. The purpose of this document is to establish whether a later prototype would be scientifically useful, measurable and feasible; it is not an instruction to start building one.

## 1. Value criteria before any prototype

A later artifact is valuable to this thesis only if it can (1) support a declared deployment-configuration contrast, with component placement explicit and function preserved, (2) expose independently observable physical action and state, (3) support auditable household cost assumptions, and (4) produce interpretable positive, negative or null findings under declared network conditions. More features, a fashionable DT label or an assumed hybrid win are not value criteria. The lighting example is a tractable measurement vehicle, not proof of household market demand or the added benefit of DTs over ordinary IoT control. A prototype that merely reproduces broker latency, shows a dashboard or compares different controllers would not answer the approved questions.

The chain to challenge is **research question → required observable → validity/authority requirement → minimal scenario → feasibility evidence**. If any link fails, revise the grounding first; do not compensate by building a larger system.

## 2. Recommended minimal scenario

**One low-voltage room-lighting demonstrator:** a safely enclosed, current-limited LED and rated driver; one networked microcontroller that samples a light sensor and executes commands; a household edge host; one cloud host; a fixed household client/measurement host; and an independent optical reference with a timestamped acquisition device. These are required capabilities, not an assertion that the owner owns particular equipment. Use a separate reference sensor and acquisition path, not a copy of the device's delayed telemetry.

Recommend binary light control first. It provides a visible physical transition and interpretable state disagreement without a comfort predictor or slow room-temperature dynamics. A guarded low-voltage fan/tachometer is a possible later extension, not another initial workload. **No mains wiring, DIY AC switching, HVAC modification or unattended unsafe loads.** Obtain competent hardware review before assembly.

### Common application contract

- A stateful operational twin has stable device/room identity, an explicit lighting state machine, timestamped observations, provenance, versioned policy and bidirectional interaction. It distinguishes `desired_light`, sensor-derived `reported_light`, and externally measured `physical_light`. Device output-pin state is not optical truth.
- **Supervisor S** applies the same deterministic occupancy/schedule trace and fixed history-window rule to produce versioned lighting targets/permissions. It genuinely changes control behaviour, rather than being decorative cloud logging.
- **Controller C** owns the live operational twin, validates manual requests and supervisor targets, applies the same hysteresis/manual-override rules, and is the **only application actuator-command writer**. The device watchdog is an explicit higher-priority safety exception, not an alternative application controller.
- The device only acquires observations, executes valid commands, rejects duplicates/expired commands, and runs a common safety watchdog. It does not secretly implement C during cloud outages. Proposed pilot settings: 1 Hz telemetry/lease renewal; switch off after a 10 s command-lease expiry; supervisor policy refresh every 10 s and expiry after 120 s. These are explicit engineering choices to test, not literature-derived household requirements.
- All placements provide the same current-state API, manual on/off, automatic schedule behaviour, retained history and query capability. Start with a fixed 24-hour retention setting and identical seeded history. Use the same synchronization/outbox mechanism, message schema, QoS, persistence, TLS/authentication, retries, idempotency and ordering rules. Acknowledge acceptance separately from observed physical completion.
- When policy expires, C must enter the same declared safe policy in every deployment. Reconnection must not replay an obsolete `ON` after a newer `OFF`; use source/boot identifiers, monotonic sequence numbers and policy/command versions.

**Scope boundary:** this is an operational descriptive/prescriptive twin, not a validated predictive simulator, an occupied-home field trial or a claim that one lamp represents every home appliance. Agree the working DT definition with the supervisor before implementation; do not add ML/CFD just to strengthen the name.

## 3. Matched placements and state authority

| Logical responsibility                                          | Edge-centric         | Cloud-centric             | Specified hybrid                                |
| --------------------------------------------------------------- | -------------------- | ------------------------- | ----------------------------------------------- |
| Device acquisition/execution/watchdog                           | Same physical device | Same physical device      | Same physical device                            |
| Transport adapter, if required                                  | Local transport only | Same local transport only | Same local transport only                       |
| C: authoritative operational state, manual API, fast controller | Edge                 | Cloud                     | Edge                                            |
| S: authoritative policy state and supervisory computation       | Edge                 | Cloud                     | Cloud                                           |
| History/model inputs needed by each module                      | Local to owner       | Cloud                     | Split by S/C ownership; synchronized explicitly |
| Household client and independent acquisition apparatus          | Fixed, external      | Same                      | Same                                            |

S owns policy versions; C owns fast control/reported state. Replicas are read-only for fields owned elsewhere. There is no competing cloud actuator writer. Instrument policy acceptance and C/S views independently. The hybrid has a genuine remote supervisory dependency, while its manual fast path intentionally matches edge-centric C. **Edge and hybrid need not differ materially in manual latency.** Compare manual, sensor-driven and supervisor-driven events separately, rather than manufacturing a hybrid advantage or pooling different paths.

Use one portable stack on Linux hosts rather than contrasting unrelated managed-DT products. Keep code, model/controller parameters, logical service requirements and functional tests fixed; record image digests and per-module CPU/RAM/storage limits. Report actual replica/buffer counts: equivalent services may legitimately need different synchronization or redundancy in different placements. Include those differences in the footprint/cost, rather than forcing equal copies or concealing extra functionality. If CPU architectures require different builds, verify equivalent outputs and record both builds—do not call them identical binaries. Broker placement and every inter-module link must appear in the deployment manifest; colocating a logical link in one arm must not silently eliminate its reliability semantics or instrumentation.

Only placement, endpoint configuration and the declared network factor should change. Replay identical input seeds and initial state. Retention, queries and required synchronization must not disappear from an inconvenient arm. Meter the full footprint of each arm, including cloud-to-edge replication, local transport, databases and idle services. Resource ceilings do not make different processors equivalent: report actual hardware, utilization and residual hardware confounding. The primary estimand is the effect of **these complete deployment configurations on these hosts under paired workloads**, not placement alone while all compute resources remain identical. Placement changes network paths and may change hardware/footprint together. Randomized/block-paired runs reduce ordering bias but do not remove processor confounding. A later resource-controlled sensitivity could narrow the estimand; it is not assumed here.

### Proposed authority rules to challenge before implementation

These are a concrete candidate contract, not approved or tested firmware semantics:

| Event/conflict                                 | Proposed rule and owner                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Device watchdog/invalid device lease           | Device forces OFF regardless of requested state; log safety intervention separately                              |
| Fresh S permission forbids ON                  | C rejects ON, including manual ON; manual OFF remains allowed                                                    |
| Valid manual override versus ordinary S target | C uses the manual target for a declared override duration, provisionally 15 s, subject to permission and safety  |
| No override, fresh permitted S policy          | C applies S target through the same local control rule                                                           |
| Policy expires                                 | C enters OFF-safe policy; neither C nor device invents a replacement S policy                                    |
| C/device reboot                                | Start OFF, clear outstanding commands/override, create a new epoch; require valid policy/leases before ON        |
| Reconnect/queued updates                       | Apply only current policy and command epochs/versions; fence obsolete commands before another association window |

Policy lifetime is measured from an explicitly defined issuance/acceptance boundary, not reset by repeatedly receiving a duplicate. C owns application leases and renewals; the MCU evaluates its watchdog on its own monotonic clock. Cross-host policy/command expiry requires a demonstrated clock-bound or a clock-independent lease/fencing protocol; the observation timeout does not enforce command expiry. This protocol choice remains an implementation prerequisite, not a solved timing assumption.

Under the proposed 30 s cut, hybrid C may act under its still-valid cached 120 s policy; that is local responsiveness under an old policy, **not fresh supervisory authority**. Report policy version, expiry/status and permission-related rejections alongside physical outcomes. Report policy source-age only with a justified source-time mapping; otherwise label local time-since-receipt explicitly rather than calling it policy generation age. Nominal semantic equivalence does not mean identical outage behaviour: the latter is an intended placement consequence to expose.

The primary observer is always the in-home client. A remote-client comparison can be a separate later experiment; never move the observer between arms. Enforce routing so cloud commands traverse the WAN impairment point; audit that local adapters, cached policies and the measurement apparatus cannot provide a hidden local cloud-controller bypass. During outages, lease/safe-policy behaviour remains part of the result, not a failed experiment to discard.

## 4. Event and trace contract

Every event should carry `run_id`, placement/configuration hash, workload seed, event kind, device ID, boot/session ID, source sequence, command ID where applicable, policy/model version, timestamp, clock ID, units, timestamp uncertainty and quality/status flags. Capture raw append-only records; never overwrite source times with receipt times. Keep experimental logging outside the application decision path and measure its overhead.

| Event                                                          | Boundary to record                                                     | Purpose                                                                  |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `sample_generated`                                             | Device acquisition, with sequence and an acquisition marker            | Source generation time, not publish time                                 |
| `published` / `broker_received`                                | Source send / broker ingress                                           | Diagnostic transport/queue breakdown                                     |
| `twin_applied`                                                 | Observation accepted into C/S state                                    | Internal processing endpoint, only comparable with bounded clock mapping |
| `view_applied`                                                 | Fixed household client accepts a versioned state update                | Primary externally observed digital-state/freshness endpoint             |
| `command_issued`                                               | Entry to the harness dispatch operation, marked electrically           | Primary command origin                                                   |
| `api_received` / `decision` / `device_received`                | Respective processing boundaries                                       | Diagnostics; an ACK is not completion                                    |
| `physical_transition`                                          | Independent reference crosses the predeclared optical threshold        | Primary action endpoint                                                  |
| `reported_reconciled`                                          | Client receives sensor-derived reported state matching physical target | Separate reconciliation endpoint                                         |
| `fault_start/end`, `disconnect/reconnect`, `clock_calibration` | Actual observed boundaries                                             | Failure, recovery and timing validity                                    |

### Prefer a shared clock for the primary endpoints

Use a DAQ/logic-acquisition device to capture **command-dispatch marker and independent optical reference on the same monotonic clock**. A marker at dispatch entry defines the issue boundary; host scheduling/serialization after it is included in responsiveness, not silently subtracted. Log actual API-send time as a diagnostic. Calibrate marker overhead and load sensitivity.

For freshness, also capture source-acquisition markers and fixed-client `view_applied` markers on that clock, binding each to its source key/sequence. A GPIO pulse without a proven sequence mapping is insufficient. The device's acquisition marker must be tied to the actual sample, with bounded ADC/marker skew. The view marker is emitted when the client accepts the update—not when the cloud supposedly applied it. Capture C and S views separately with unchanged observer traffic across arms. The independent reference must never feed C/S or choose their commands.

| Marker/reference       | Physical producer and connection to the household DAQ                                              | Meaning                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Dispatch marker        | Fixed household client GPIO, or characterized local marker peripheral                              | Instrumented command initiation, before request dispatch   |
| Sample marker          | Device acquisition GPIO, directly wired; sequence/boot bound through the audit channel             | Source sample event, not telemetry arrival                 |
| C-view / S-view marker | Fixed household observer GPIO/peripheral, separate labelled channels or unambiguous event encoding | Local acceptance of the corresponding received view update |
| Optical reference      | Independent shielded reference sensor/acquisition input                                            | Physical illumination at the defined observation aperture  |

No remote process is assumed to drive a local GPIO over the network. A received notification can mark household acceptance only. Delayed audit-channel metadata may identify a previously captured marker but cannot change its time; missing/ambiguous joins must remain visible. The wiring, levels, grounding, buffering and pin/channel availability need review against actual hardware. No observer/audit channel is permitted to control the lamp or supply application decision inputs.

This yields **household-observer-visible age and state error**, including delivery to that observer. It does not directly measure internal cloud age or rendered-screen latency. Internal per-hop timestamps may be collected, but do not subtract unrelated wall clocks. If a shared-clock acquisition is infeasible, establish and repeatedly verify affine clock mappings/offset-drift bounds; record residual uncertainty before, during and after runs. NTP being enabled is not proof of sub-millisecond accuracy. If uncertainty cannot resolve a claimed difference, report an interval/unresolved comparison or redesign the instrumentation.

Start with a proposed 1 kHz reference/marker capture capability; verify actual sampling, jitter, sensor bandwidth and buffer loss. Sampling quantization, marker skew and optical response all belong in the uncertainty budget. **This specification is not a measured 1 ms accuracy claim.** Avoid subtracting guessed calibration delays to create smaller latencies.

## 5. Four operational metrics

### 5.1 Latency — RQ1

`L_action(i) = t_independent_transition(i) - t_command_issue(i)`.

For a binary lamp, calibrate stable OFF/ON reference distributions in controlled optical geometry. Predeclare ON/OFF thresholds with hysteresis, for example 70%/30% of the calibrated span, and a 5 ms stable-state confirmation rule. The endpoint is the first qualifying crossing followed by that dwell, not the API response or desired-state write. Define the same proposition for the device and reference: **the lamp provides the calibrated binary illumination level at the instrumented aperture**, not output-pin voltage or room-wide illumination. Each sensor needs a fixed mapping to that proposition. In the 30–70% band retain its previous classified state; an initially ambiguous state is unknown. The action timestamp is the initial qualifying crossing, validated by the following 5 ms dwell; record detection/confirmation completion separately. Freeze thresholds before comparison. Measure the device/reference disagreement at source-sample time in a direct baseline so spatial/filter/classifier bias is not attributed to placement. Record reference noise, ambient-light sensitivity, saturation and observer response time. If optical discrimination fails, stop rather than interpreting a GPIO voltage as a physical light transition.

Use serialized, identifiable commands with sufficient dwell/guard time to attribute each transition. Label commands whose target already matches the pre-command physical state as **no-op**, not zero-latency physical actions. Preserve them in the attempt ledger. After a missed action, a scripted next target may be a no-op; report this explicitly rather than changing the workload using ground truth. Separate manual-command latency, sensor-driven response and supervisory-policy-to-action latency by their actual origin boundaries.

Report per-run **successful-action-conditional** median and p95 only where supported, plus all attempted/eligible/no-op/completed/late/failed counts, timeout fraction and deadline violations. Show target-state completion by deadline over all intended-valid requests, with already-at-target cases labelled, and transition completion over the subset physically requiring a change at issue. Preserve both denominators; policy rejection, expiry and loss of an otherwise valid target-changing request remain noncompletion outcomes, not exclusions. Deliberately invalid policy probes form a separate diagnostic stratum. If physical state at issue is unknown, retain an **unknown-at-issue** stratum: the request cannot be classified as no-op or transition-needed, but stays in the all-valid-request ledger. Distinguish confirmed noncompletion from an unadjudicable outcome caused by missing reference coverage. For N valid requests with K confirmed deadline completions and U unadjudicable outcomes, show coverage and, where useful, completion-rate bounds K/N to (K+U)/N. Unknown-at-issue does not necessarily mean unknown target-state outcome if adequate later observation confirms it; it still prevents an unjustified action-transition classification. Proposed pilot operational deadline: 250 ms for interactive manual commands; observation timeout: 3 s. Both are provisional task choices requiring supervisor agreement. A timeout is an outcome, not an exclusion; a later response is flagged late. Latencies after the observation limit are right-censored, not set equal to 3 s. A five-second gap alone does not prevent a timed-out command from executing later. Before a subsequent association window, demonstrate a maximum outstanding lifetime or an acknowledged fencing/draining barrier; otherwise pause the scripted generator, record missed scheduled attempts/drain time, and do not guess which command caused a transition. Validate this specifically during reconnection. Report before-outage, outage and recovery phases as well as whole-run summaries. Do not call survivor-only medians overall responsiveness or report precise p99 from this small pilot. In outage conditions emphasize completion by deadline and recovery, not just completed-command latency.

`L_reconcile = t_reported_reconciled - t_command_issue` is separate. Sensor ingestion/application delays are diagnostic, not substitutes for action latency. Unknown/ambiguous command-transition joins invalidate that observation and require an explicit accounting, not nearest-neighbour guessing.

### 5.2 Household lifecycle ICT monetary cost — RQ2

Use one currency and consistent tax treatment, with **1-year and 3-year horizons** as initial comparison scenarios; optional 5-year sensitivity. Define a household service boundary including attributable devices/gateway, local ICT energy, required cloud services, storage, transfers, messaging/API operations, incremental connectivity, replacements and an explicit maintenance assumption.

`TCO_p(H) = K_p + replacements_p(H) - residual_p(H) + sum[y=1..H](electricity_p,y + cloud_p,y + incremental_network_p,y + maintenance_p,y)`.

`K_p` is attributable acquisition/setup cost, not hardware divided by H if reporting total H-year expenditure. Declare zero real discounting in the base case or show a consistently discounted alternative. Use zero residual value in the conservative base case unless a realizable resale assumption is documented; test alternative salvage values explicitly. Never subtract an undiscounted residual from a discounted model without explanation. Separate initial cash purchase, steady-state annual cost and total-horizon cost.

- Report **dedicated deployment** and **existing shared gateway** scenarios separately. Dedicated hardware includes its full idle power. Shared hardware uses an explicit attribution rule plus incremental measured power; show sensitivity instead of pretending an already-owned host is free. Include only genuinely incremental internet/router costs in that scenario.
- Treat common sensors/device-controller hardware consistently; show totals as well as architecture differences. Keep lighting-load electricity separate from ICT electricity, and do not credit control/comfort savings to placement. Exclude the research DAQ, reference sensor and experimental workload generator from household TCO, but list them as experiment costs. A real household gateway cannot be relabelled instrumentation to avoid charging for it.
- Measure local input energy with a suitable meter across idle and representative workload/outage recovery periods. Short CPU samples are not watts. Cloud CPU utilization is not a bill: map provisioned VM time, disks, snapshots/backups, broker/message operations, ingress/egress direction, minimum billing units and required services to the selected tariff. Include hybrid synchronization and retry traffic.
- Maintain an input ledger: value/unit, placement, quantity basis, measured versus quoted versus assumed, provider/product/region, public pricing URL, retrieval date, currency/exchange-rate date, tax, free-tier/credit expiry and uncertainty range. No price or household bill is established in this design revision. Any short experiment invoice must be distinguished from a tariff-based 24/7 projection.
- Use piecewise idle/busy/outage duty cycles justified by the declared household workload. Do not extrapolate a five-minute burst as continuous annual usage without stating it. Show uncertainty/sensitivity for hardware lifetime/replacement/residual, power tariff, retention, sample rate, device count, cloud plan and pooled-service allocation. A shared cloud service needs a stated household allocation, not a fictitious unlimited free tenancy.
- Base maintenance may exclude monetized owner time **only if explicitly labelled**; report hours/tasks separately and add an hourly-value sensitivity. A billable support plan belongs in the base cash model if required. Avoid importing Stogia's upfront estimates or Isiyaku's sensing/reference comparison as lifecycle prices.

A zero-cost pilot or lower CPU use cannot validate lifetime cost. This metric will combine measured inputs, dated public tariffs and declared lifecycle assumptions, with uncertainty shown.

### 5.3 Data freshness — RQ3a

For observed view `v` and field/source `k`, let `u_v,k(t)` be the generation time of the newest valid observation represented by that view at time `t`:

`AoI_v,k(t) = t - u_v,k(t)`.

Use the latest **accepted generation**, not receipt time, repeated polling time or a stale packet's timestamp. Keys include device, boot/session and source sequence. An older out-of-order record cannot reset age. Define age per relevant field/source rather than assigning a recently updated policy timestamp to an old sensor value.

Primary endpoint: the fixed household client's C view of **MCU-origin sampled fields**, whose generation markers are identifiable on the DAQ clock. Also report those fields as represented in the S/replicated view to expose hybrid divergence; name both observer and underlying state owner. Carry the represented input source key through S processing: the newest received packet or S output timestamp must not replace the generation time of the observation actually represented. Remotely generated policy/model fields have a different source clock; their source-based age requires a separately justified clock mapping/common-time mechanism. Without it, report version lag or clearly named local time-since-receipt, not source AoI. Household receipt markers alone cannot establish remote generation time. Measure time-average age `integral(AoI) / T`, time-weighted age quantiles, maximum age and fraction above a declared threshold, initially 2 s for 1 Hz pilot telemetry. This threshold is a proposed operational choice, not a literature norm. Integrate the sawtooth between updates or use a declared regular observation grid; packet-weighted means are not time-average age.

Hold the last valid client record through a disconnection so age increases. Before any valid sample, age is unknown/uninitialized; report that duration rather than setting it to zero. Never discard an outage tail because no new packets arrived. Keep **first-arrival latency**, **age of every retrieved record**, and **continuous held-view AoI** distinct. Famakinwa's approximately 33 s first-arrival and 300 s retrieved-record age do not demonstrate an optimization from 300 to 33 s.

### 5.4 Independent physical/digital state error — RQ3b

For independently observed binary optical state `x_ref(t)` and the client's sensor-derived reported state `x_view(t)`:

`D_v = integral[valid interval] 1[x_ref(t) != x_view(t)] dt / T_valid`.

Report disagreement duration and fraction, episode durations/maximal episode, and total reference/view-valid coverage. Keep missing/invalid-reference time and unavailable/uninitialized digital-state time visible alongside the denominator; do not silently reduce `T_valid` until failure looks accurate. A held, timestamped old client state remains evaluable and may be wrong during outage. Desired state is not the comparison target.

Capture the reference independently at the declared acquisition rate; use causal zero-order holding of reported updates, not retrospective interpolation or time shifting. Unaligned error is the primary result. Optional small, labelled physical disturbances (e.g. a safe low-voltage output inhibit) can test detection of real changes not inferred from the command; their timing is observed externally and the oracle must not inform application logic.

If continuous illuminance error is later included, calibrate both sensors to a common physical unit with uncertainty and matched geometry; then report MAE/RMSE and fraction exceeding a declared tolerance. Without that calibration, report dimensionless normalized signal or binary state—not invented lux accuracy. Ground truth from the same delayed telemetry, prediction error against historical replay, MQTT session state and database consistency are not substitutes. AoI and error remain separate: old state can be correct; fresh state can be wrong.

## 6. Small instrumentation-first pilot — not run

**Purpose:** decide whether the instrument, matched artifact and cost-input collection are feasible before committing to a full comparison. Counts and thresholds below are operational proposals, **not power-backed sample sizes or achieved measurements**. This task neither performs nor assigns implementation, provisioning, purchasing or pilot execution. The stages below specify evidence a future implementation team would need, if the owner separately chooses to pursue it.

### Stage A — inventory, safety and semantic equivalence

Confirm available hardware/capabilities, cloud spending cap, provider/region, working DT definition, policy/override semantics and the safe electrical assembly. Use deterministic functional traces to test all placements before network faults. Proposed gate: the same accepted command/policy sequence produces the same expected desired/reported-state transitions and retained-history/query outputs in fault-free conditions; all component manifests and authority tests pass. Account explicitly for expected differences due solely to timing. If functionality differs, fix the artifact rather than attributing the difference to placement.

### Stage B — instrument without a WAN comparison

1. Calibrate stable ON/OFF/reference noise and the crossing/dwell rule. Check ambient-light and sensor saturation effects.
2. Verify DAQ timer rate, source/sample-to-marker and client-update-to-marker mappings, buffer continuity, boot/reset handling, clock uncertainty and append-only trace joins.
3. Use a local dummy/loopback path and a known injected delay to check that the analysis recovers ordering and delay within its measured uncertainty. The loopback is an instrument check, not a household deployment result.
4. Proposed small check: 20 alternating transitions and 10 no-op/duplicate/expired-command cases; compare instrumentation enabled/disabled where a valid independent measurement remains available. Verify the apparatus does not alter command authority.

**Gate:** investigate every unexplained missing/duplicate join or optical misclassification in these checks; do not repeat until a clean subset appears. Document timer quantization/drift, sensor/filter response, threshold/dwell detection, acquisition-marker skew, view/dispatch marker latency and buffering, with each bound labelled analytical/worst-case or empirical and tested in both polarities/representative host load. Twenty transitions do not establish a universal worst-case bound. Total primary timing uncertainty at most 2 ms and perturbation at most 1 ms are initial engineering targets only; justify them against a pre-agreed minimum effect worth interpreting. These may require better acquisition hardware. If those targets fail, improve instrumentation or explicitly restrict resolution/claims before continuing—do not report a 1 ms edge/cloud difference. Excluded instrument failures need counts, reasons and retained raw diagnostics. Do not silently recalibrate thresholds per placement.

### Stage C — route/authority and outage probes

Verify component locations, process/network routes, image/configuration fingerprints and absence of a local C in the cloud arm. Cut only the WAN path. Log actual impairment onset/end, watchdog expiry, cached-policy expiry and reconnection. Confirm a stale queued `ON` cannot supersede a newer `OFF`; duplicates cannot create extra physical actions; a reboot cannot reuse an old source key. Failure/deadline outcomes are valid observations; invalid instrumentation or an unintended controller bypass is not.

### Stage D — bounded comparative feasibility runs

Proposed initial matrix, after A–C pass:

| Factor     | Initial levels                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| Placement  | Edge-centric / cloud-centric / specified S-cloud+C-edge hybrid                                                 |
| WAN        | Measured baseline; +100 ms delay in each direction; baseline with one 30 s WAN outage                          |
| Workload   | Same 1 Hz physical telemetry, fixed occupancy/policy trace, serialized scripted manual targets                 |
| Repetition | 3 independently restarted runs per placement/condition: 27 runs                                                |
| Window     | 60 s declared warm-up, then 5 min observation; outage at the same scripted point                               |
| Commands   | Up to 60 manual attempts per measurement window, 5 s apart, 3 s timeout; guard against overlapping attribution |

The impairment values are **added delays**, not an assertion of total 200 ms RTT. Measure the baseline, actual bidirectional RTT/loss and the impairment tool configuration. Keep the device LAN unchanged. Verify which S/C, broker and replica traffic crosses the impairment point. No jitter/loss/burst/CPU factorial yet. Schedule supervisor/sensor-response events away from manual measurement windows or label their competing authority explicitly; do not pool them as manual latency.

Randomize the nine configurations within each of three restart blocks; pair the same replay seed/history across arms, retain actual run order and machine/load metadata. Warm-up establishes a known initial view; separately retain startup and time-to-ready, rather than implying cold-start results from warm runs. If readiness fails, record the failed run and cause. Three runs estimate feasibility/range, not reliable population tails, equivalence, statistical power or universal recommendations.

### Stage E — pilot review and full-study go/no-go

Inspect actual traces and failure accounting, not just plots. Proceed only if physical action is independently discriminable, primary timing resolution is adequate, source/view sequence joins are complete or fully explained, all functions/authority match, WAN impairment/recovery is verified, and a cost ledger can account for all deployed services and measurable local energy. A poor-performing arm is not a reason to fail this gate; invalid measurement is.

Produce: deployment/configuration manifest; calibration/uncertainty report; raw event/physical traces plus parser checks; run/attempt/exclusion ledger; per-run latency/completion, age and disagreement summaries; power/network/resource observations; dated price/assumption ledger; and a short list of changed design decisions. Keep credentials, private household traces and full copyrighted papers out of the repository.

Use observed **run-level** variability and the desired effect/interval precision to choose full-study durations and independent repetitions. Successive packets within a run are not independent household trials. With this small pilot, descriptive paired differences/ranges are safer than precise confidence claims. A later full evaluation should use run/block-aware intervals or an appropriate hierarchical/time-dependent method; choose and justify it before outcome-driven exclusions or additional runs.

## 7. Trade-offs, interpretation and remaining decisions — RQ4

Report cost, completion/deadline failures, latency, freshness and state disagreement together for each network condition and each named view. Plot trade-offs/Pareto dominance without hiding uncertainty. A weighted winner needs explicit household preferences; it cannot replace the raw outcomes. If all arms meet the practical deadline, a tiny speed difference may not matter. If an arm loses actions, a low survivor median is not a benefit.

Expected hypotheses are not findings: edge/hybrid C may retain local response during WAN failure while S/cloud views age; hybrid may cost more than edge for this small task; cloud may avoid a dedicated edge host. Measure rather than select settings to guarantee any of these. Availability/recovery is a secondary operational outcome here, not a full privacy/security study.

**For any separately commissioned future prototype, owner/supervisor decisions would remain:** approve the one-light scenario and DT definition; identify actual hardware/reference/DAQ; agree S/C policy semantics and practical thresholds; select portable stack, cloud provider/region and spending cap; agree horizon/currency/tax/maintenance assumptions; approve safety and any physical-fault injection. None prevents documenting this design now, but none should be invented or silently provisioned. Review UniTwin/Bellavista and the remaining high-priority inaccessible methods through lawful institutional access before finalizing a novelty claim; a matching predecessor changes the framing to replication/extension, not the validity of the proposed experiment.

## 8. Challenge, revision and human-review record

**Owner scope clarifications, 2026-11-24:** ground a valuable future prototype; do not build one. Apply rigorous, frequent challenge and seek real peer/supervisor review. This phase performs evidence/design work only. Two independent AI-assisted adversarial critiques reviewed literal briefs of the proposed methods and evidence/cost framing, followed by a third independent challenge of the written revisions, in addition to the earlier source and feasibility reviews. The third pass identified further estimand, remote-origin age and unknown-outcome qualifications; these were incorporated rather than treated as approval. They are not external peer reviewers, and no human approval or instrument validation is claimed.

| Challenge raised                                                                                    | Revision/response in this grounding                                                                                                        | Remaining status                                                                           |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| A remote cloud process cannot directly mark the household DAQ clock                                 | Added physical producer/wiring/endpoint table; remote application timestamps remain diagnostic; C/S view markers mean household acceptance | Requirement clarified; actual wiring, latency and sequence mapping unverified              |
| Optical truth and the MCU's reported variable may differ                                            | Defined one binary proposition, band/dwell semantics and direct source-time sensor/reference baseline                                      | Calibration/geometry validity pending any future feasibility work                          |
| S/C/manual/watchdog authority and expiry were underspecified                                        | Added priority/reboot/reconnect table; watchdog explicitly an exception; policy age distinct from physical responsiveness                  | Human review and a validated expiry/fencing mechanism still required                       |
| A timeout or spacing does not prevent late-command contamination; success-only tails reward failure | Added fencing/draining prerequisite, all-request and transition-needed denominators, conditional-latency labels and outage-phase summaries | Must be demonstrated before a later experiment; no successful-action ranking now           |
| A 1 kHz specification/20 checks cannot prove a 2 ms bound                                           | Added explicit uncertainty-budget components, load/polarity checks and empirical-versus-worst-case distinction                             | Numerical targets provisional; meaningful-effect and instrument choice need review         |
| Same software/copy count does not guarantee fair service                                            | Distinguished logical service equivalence from actual replicas/buffers and intended outage differences; all footprint costed               | Functional/routing tests not performed; processor confounding remains                      |
| An apparent literature gap is not established absence or automatic novelty                          | Retained named competitors, access unknowns, primary locators, preprint status and replication/falsification framing                       | UniTwin/Bellavista methods and other high-priority follow-ups unresolved                   |
| Short runs, discretionary accounting or one LED cannot justify household-wide rankings              | Pilot limited to feasibility; cost boundary/scenarios/duty cycles explicit, zero-residual base clarified; no universal conclusion          | No performance/cost result; full-study design and sensitivity choices require later review |

“Addressed” here means incorporated into the written requirements, **not empirically resolved**. No critique is treated as evidence that the proposed apparatus works. Human review may reject the scenario, DT definition or cost boundary entirely; record that outcome rather than protecting the design.

### Repeated review gates for whoever later pursues the research

1. **Grounding review now:** supervisor/domain peer challenges the claim–source table, research-question alignment, DT definition, scientific value and unresolved predecessors. Record reviewer role/date, objections, source/section affected, disposition/reason and unresolved issue. No approval has yet been obtained.
2. **Before any separately commissioned implementation:** domain and measurement/safety reviewers challenge functional contract, authority/expiry, wiring/reference validity, required hardware, cost/service boundary and feasible budget. Freeze or version the chosen requirements; the owner decides whether implementation is worthwhile.
3. **After any later instrument/feasibility assessment:** a reviewer not responsible for the parser checks raw traces, exclusions, missingness, clock/calibration evidence, actual equivalence/routing and cost inputs. Publish failures and update the protocol before selecting full-study replication counts. Do not use a favourable pilot ranking as a go/no-go criterion.
4. **Before full evaluation and again before conclusions:** preregister/version hypotheses, practical thresholds, repetitions, analysis/denominators and stop/exclusion rules; then challenge effect sizes, dependence, uncertainty, sensitivity and limits against the raw evidence. Any deviations need dated reasons. Null results and unresolved comparisons remain reportable.

Keep this objection register in the existing PR/research notes rather than multiplying proposal documents. Formal peer review means review by actual qualified people through an identified process; an AI critique, automated repository check or a journal venue of a cited source does not confer that status on this design. The owner can take these notes to a supervisor/human reviewer; arranging or claiming that external review is not silently included in the current deliverable.
