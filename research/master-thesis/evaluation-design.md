# From literature to a defensible evaluation

These are research-design recommendations, not empirical results or claims already established by the literature. They operationalize the approved proposal and the critical distinctions in the screened papers. Final thresholds, hardware, prices and workload parameters remain to be selected.

## Contribution and provisional gap

Do not claim “no prior comparison exists.” A defensible working gap is: **limited evidence for a controlled, functionally matched, physical smart-home DT comparison of edge-centric, cloud-centric and explicitly specified hybrid placement that jointly measures command-to-physical-action latency, household monetary cost and sensor/actuator state alignment under realistic network conditions.**

This narrower gap survives finding edge/cloud comparisons in industrial DTs or non-DT homes, but must be checked against each new directly relevant primary study. Maintain a gap table, not just a paragraph. A candidate that covers all the dimensions should trigger a replication/extension framing rather than being excluded to protect novelty.

## Keep the artifact constant; change placement

Define placement per component, not just three marketing labels:

| Component                         | Edge-centric   | Cloud-centric        | One testable hybrid                   |
| --------------------------------- | -------------- | -------------------- | ------------------------------------- |
| Protocol adapter/device interface | Local          | Local transport only | Local                                 |
| Operational current-state store   | Local          | Cloud                | Local authoritative operational state |
| Command validation/control logic  | Local          | Cloud                | Local                                 |
| Live model/state estimation       | Local          | Cloud                | Local minimal live model              |
| History and heavier analysis      | Local          | Cloud                | Cloud                                 |
| User API                          | Same semantics | Same semantics       | Same semantics                        |

This hybrid is a **particular split**, not representative of every hybrid architecture. If a heavy predictive model is moved to the cloud, document whether the artifact's live control loop still provides equivalent functionality. Keep the model, command semantics, message QoS and persistence settings unchanged unless a separate experimental factor explicitly tests them.

Cloud-centric devices may still need a local gateway for Zigbee/BLE or protocol translation. “No local computation” is not realistic; distinguish transport/adapter work from authoritative twin/control work. Do not compare different full platforms and attribute every difference to placement. Either use the same portable software stack across placements, or report platform choice as a confound.

## Scenario recommendation

Start with one room and a safe, reproducible sensing/actuation task: environmental sensor plus a low-voltage light/fan or actuator with independent physical feedback. Add two interaction patterns within the same scenario: periodic telemetry and event-triggered/user commands. A simple environmental rule supplies realistic automation without turning the thesis into a CFD or comfort-model project.

If thermal comfort is chosen, physical dynamics are slow: distinguish communication/control delay from the time until room temperature changes. A window/fan position sensor can measure action completion while temperature measurements evaluate state error. Never infer physical actuation from a broker acknowledgment or the desired-state field.

Define why the system qualifies as a DT under the chosen working definition: physical counterpart and stable identity, explicit digital state/model, timestamps and contextual metadata, ongoing synchronization, and implemented bidirectional behavior. State whether it is descriptive, predictive or prescriptive. A dashboard plus MQTT is not automatically a sufficient DT contribution; conversely, predictive simulation should not be added solely for the name if the selected definition does not require it.

## RQ1: latency

Instrument at least:

1. command issue;
2. API ingress;
3. controller decision/state update;
4. device receive;
5. independently confirmed physical transition;
6. reported-state reconciliation visible to the client.

Primary command latency: `L_action = t_physical_transition - t_command_issue`. Report completion/reconciliation latency separately. Sensor path: `L_ingest = t_state_visible - t_sample_generation`. Define command source placement (in-home client versus remote client); moving the observer changes the path and can reverse conclusions.

Use a common monotonic measurement host where feasible; otherwise synchronize clocks and quantify residual uncertainty. Retain event IDs to connect all timestamps. Clock uncertainty can dominate small local delays. Preserve raw traces and measure instrumentation overhead. Report median, p95, p99 where sample size supports them, timeout/failure rate and deadline violations. A failed command must not disappear from latency analysis simply because it never completed. Tail estimates require enough independent observations; do not report precise p99 values from a handful of events.

## RQ3: state alignment is several different quantities

For latest accepted, source-timestamped observation at time `u(t)`, `AoI(t) = t - u(t)`. Use the newest valid generation timestamp, not the receipt time or a stale out-of-order packet's timestamp. Report time-average age, age quantiles and fraction over a predeclared threshold. Clarify the observer: local twin, cloud twin and user-visible view may have different ages.

AoI measures freshness, not correctness. A stable room can have old but correct values; a fast-changing actuator can have low age and still be wrong. Also measure:

- numeric state error `e(t) = x_reference(t) - x_twin(t)`, with MAE/RMSE and error over a physical tolerance;
- discrete-state disagreement time fraction, `integral 1[x_physical(t) != x_reported(t)] dt / T`;
- command-to-reported-state convergence time and divergence duration after disconnection;
- command outcome and lost/duplicate/stale-command handling.

Sample ground truth independently of the path being tested. Evaluating a twin against the very same delayed observations that populate it cannot reveal unobserved physical changes. For discrete actuators distinguish **desired**, **reported** and **independently observed physical** state. Do not overwrite reported state on command receipt and call that physical consistency.

Age of Incorrect Information and value-aware updates are promising extensions if conventional AoI fails to explain state error, but are optional: define their exact model before adopting a name. Do not conflate physical-state alignment with distributed database consistency guarantees. A hybrid can keep local control fresh while cloud history is stale; measure both rather than presenting one as the other.

## RQ2: household cost boundary

Report a common horizon (e.g. one and three years) and incremental versus dedicated-hardware assumptions. A transparent model is:

`TCO(H) = hardware_attributable + replacement - residual_value + sum_H(local_electricity + cloud_compute + cloud_storage + cloud_operations + cloud_transfer + other_incremental_fees)`.

Declare currency, tax treatment, tariff date, region, billing granularity, storage retention, uptime assumptions, initial/free tiers and whether the household already owns an always-on gateway. Common sensors/network equipment either cancel from a differential comparison or must be included consistently. A local-only setup is not free: idle energy and hardware dominate some small workloads. Cloud bytes are not automatically billed identically in both directions; distinguish ingress, egress and message/API charges. Include messaging/broker charges when using managed IoT services.

Measure CPU, RAM, disk, bytes and power as resource inputs. Cloud CPU utilization does not directly equal a bill; map usage to the actual charging model. Separate measured experiment bills, tariff-based steady-state projections and estimates. Do sensitivity analysis over device count, message rate/payload, retention, local power cost, hardware amortization and free-tier expiry. Existing household internet subscription is not automatically an incremental deployment cost. Monetary time valuation for maintenance can be an explicit sensitivity scenario, not an invented hourly estimate hidden in the base case. Do not count reduced HVAC energy as architecture savings unless the same control task and outcomes are controlled.

## Controlled experiment factors

Use a staged design instead of an unmanageable full factorial:

- nominal home workload;
- telemetry bursts/concurrent commands;
- increasing device load, bounded by real household relevance;
- controlled WAN RTT/jitter/loss and brief outages;
- recovery/reconnection with queued updates;
- a separate local CPU saturation condition if feasible.

Keep local device network conditions constant while varying WAN effects. Document actual cloud region and measured baseline path. Randomize configuration order, block by day/time/device where appropriate, repeat independent runs and use a fixed replay trace plus a smaller real-sensor validation. Warm-up, caches, container startup/cold starts and broker persistence must be specified. Do not treat successive packets from one run as independent replications. Choose repetition counts from pilot variance and desired interval precision, not a conventional round number. Use run-level confidence intervals/effect sizes, paired comparisons where matched traces justify them and a method that respects temporal dependence.

Privacy and availability are important contextual constraints but are not automatically measured by latency or local placement. WAN outage success rate/recovery time is a manageable secondary outcome aligned with the existing experiment; a full security/privacy assessment is a separate thesis-sized scope.

## RQ4: interpretation

Plot Pareto fronts/trade-off scatterplots for cost, tail latency and state error/freshness under each network/workload condition. A weighted overall score requires declared user preferences; it should not replace the raw outcomes. Test conditional recommendations such as “local actuation with cloud history under unreliable WAN,” rather than presupposing the hybrid wins.

Generalize only to the tested split, hardware class, network envelope and workload. A single cloud VM versus one gateway does not establish universal edge superiority. If all deployments meet practical interaction deadlines, a statistically faster result may be operationally unimportant; report the effect size relative to the task requirement. Conversely a low mean latency with rare lost actions is not a better user experience.

## Design refinements from the citation-search extension

- **Separate first arrival from record age and transport delay.** Famakinwa (L097) shows how cloud polling repeatedly retrieves old records. Log device sample/generation, first ingestion, first observation and twin-application timestamps. Identify duplicates by source key/sequence rather than calling repeated retrieval a new update. A polling interval is an experimental factor, not a constant to hide inside “network latency.”
- **Audit clocks and exclusions.** Predefine synchronization, uncertainty bounds, negative-latency flags and exclusion reporting. The residential preprint removed 22 negative timestamp-misalignment observations; avoid silently cleaning away evidence of invalid timing. Report both unfiltered diagnostics and justified analyzed samples.
- **Do not align away actionable delay.** Trace-based fidelity (L073, abstract-screened) can complement state comparison, but report unaligned state error and physical-action timing separately. This is a design recommendation, not a verified criticism of that paper's full method.
- **Distinguish physical truth from software state.** EDGELESS function state, DT migration state, MQTT session continuity and a mirrored last-reported sensor value are not independent ground truth. Prediction RMSE against historical replay (L094) is also not automatically live physical/digital tracking error. Instrument independent physical observations and state-reference validity.
- **Audit cost arithmetic and scenario boundaries.** Stogia (L098) is useful household upfront-cost evidence, but deployment time/memory scenarios are not lifetime TCO. Separate household hardware/setup, recurring cloud/network fees, local energy, maintenance and horizon; state attribution when an existing household gateway is shared. Preserve sensitivity ranges and verify totals instead of borrowing an unexamined “cost reduction” percentage.
- **Retain computation-inclusive freshness.** Age of Processing (L077) supports timestamps after actual processing/application, not only broker receipt. Keep this separate from command-to-independently-observed-action latency. KTWIN allocated-resource savings and ActSyncDT communication savings are potential cost inputs, not household currency measurements.
