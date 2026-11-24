# Literature synthesis and implications for the approved thesis

## Conclusion

The approved topic is worth pursuing, but its strongest justification is **not** that edge/cloud DTs or hybrid smart-home DTs have never been evaluated. Close prior work exists. The contribution should be a **functionally matched three-deployment comparison in a bounded physical smart-home testbed** that jointly evaluates action latency, private-user ICT cost and digital/physical state alignment, with explicit network and workload conditions.

The current corpus contains **99 references**: 79 newly added Zotero records and 20 existing records organized into the project collection. **40 received targeted full-text inspection, 58 substantive abstract screening, and one remains metadata-only background.** These are access depths, not quality scores. The 99 include surveys, definitions, methods, preprints and a thesis, not 99 direct empirical DT comparisons. The initial 67-source map was extended on 2026-11-21 by one backward/forward citation-search round; see the [procedure](snowballing-process.md) and [round report](snowballing-round-1.md). No result here proves the complete absence of an earlier study matching the proposed bundle.

### Citation-extension implications

The new sources further narrow, rather than simply confirm, novelty:

- **UniTwin comparative benchmark (L080)** explicitly names sensor/actuator feedback, synchronization/event-response metrics and resource-utilization cost. Its full text remains a priority access gap; a broad absence claim about quantitative framework comparison is unsafe.
- **Famakinwa et al. (L097)** already measure residential cloud-DT first-arrival latency, record age and reporting/polling effects. Targeted full-text inspection also reveals clock-misalignment outlier exclusions and explicit exclusion of closed-loop actuation. Residential temporal-fidelity evidence is not absent, but it is not the proposed matched placement experiment.
- **Stogia et al. (L098)** provide home-energy DT deployment and upfront-cost scenarios. They are not audited lifetime ICT TCO, and the 50-household scaling comparison is not a randomized 50-home trial. The monetary gap must concern a stated lifetime/attribution boundary, not absence of all household cost estimates.
- **Trace-alignment fidelity (L073), state replication (L070), ODTE (L076) and synchronization/bias-cost optimization (L074)** provide existing state-correspondence methods. **Age of Processing (L077)** and semantic **Age of Staleness (L078)** show why computation endpoints and source dynamics matter. Do not relabel them as one interchangeable state-error measure.
- **KTWIN (L084)** and **EDGELESS (L086)** add resource/scaling and function-state baselines, not household monetary TCO or independent physical-device state truth. **Wang et al. (L099)** add a two-home, two-month DT deployment precedent.

The working contribution is a bounded physical-testbed extension/replication of specified complete deployment configurations, but the closest inaccessible comparison papers must be checked before this is presented as a verified literature gap. Detailed support, limits, non-inclusions and unresolved leads are in the round report and paper notes.

## Clustering: use several axes, not one folder hierarchy

A paper can be useful on one axis and weak on another. The [CSV](evidence-matrix.csv), [JSON](evidence-matrix.json), and [paper notes](paper-notes.md) retain the distinctions.

| Main evidence stratum                            | Representative sources                                                                                               | Role in the thesis                                                            | Transfer limit                                                                                     |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| DT meaning and architecture                      | Minerva 2020; Wang 2023; Xu 2023; Ferko 2022                                                                         | Define the artifact, component boundaries and DT capabilities                 | Definitions and architecture frequencies do not prove deployment superiority                       |
| Direct smart-home DTs                            | Picone 2023; Isiyaku 2026; Bouchabou 2023; Asvadi 2022; Zdankin 2022                                                 | Closest related work, realistic uses, state/behavior and software lifecycle   | Different tasks and endpoints; not interchangeable experiments                                     |
| Adjacent building DTs                            | Clausen 2021; Hosamo 2023; Desogus 2023; ElArwady 2024; Iqbal 2025; Co-zyBench 2024                                  | Comfort, sensing, models, real-building evaluation and simulation workloads   | Offices/classrooms and HVAC objectives differ from household ICT economics and interactive control |
| DT placement/implementation comparisons          | Knebel preprint 2020/rev. 2021; Bellavista 2024; Chukhno 2020/2022; Picone fluid computing 2024; Zhang preprint 2023 | Explicit placement, runtime and communication trade-offs                      | Emulation/optimization, cloud-platform changes and simplified delays limit causal transfer         |
| State freshness, correctness and synchronization | Yates 2021; Maatouk 2020/2023; Sun 2020; Ornee 2021; Champati 2019; Li 2024 ×2; Loubany 2025                         | Define RQ3 and avoid conflating age, delay and error                          | Networking/source models are conditional; not home-deployment outcome evidence                     |
| Supporting benchmarks, cost and methods          | EdgeBench; DeFog; Ali-Eldin 2021; Martens 2012; Heinrich 2023; Kalibera/Jones; Peffers; Kitchenham/Charters; Wohlin  | Workload/control templates, cost boundary, uncertainty and review/DSR process | Non-DT results and organizational cost models require explicit adaptation                          |

Additional extraction axes are: **home vs non-residential vs industrial/network domain; real/emulated/simulated/theoretical evaluation; operational bidirectional DT vs visualization/synthetic model; component placement; controller/model equivalence; observer location; metric endpoints; cost boundary/horizon; state-reference independence; network impairments; repetitions; read depth; bibliographic version; RQ relevance and reading priority.**

The current matrix is a screening-level evidence map. Several detailed fields intentionally remain “not fully extracted”; this is more honest than inventing hardware, sample sizes or a claim that a paper lacks a feature. Fully extract the closest primary studies next.

## 1. Closest work changes the novelty argument

### Picone et al., 2023 — read this immediately after the relevant Minerva sections

[DOI: 10.1145/3573206](https://doi.org/10.1145/3573206).

This is not just an abstract edge proposal. The lead inspected the owner-library full text, including the later §§4.3–7 recheck:

- modular implemented Edge Digital Twins;
- a **local** Ditto baseline, which is a framework comparison rather than a cloud-placement comparison;
- real Hue/IKEA sensing and actuation-response tests in §§4.3/5.4;
- comparison with Azure cloud twins, with the consumer in the cloud versus an edge consumer and changed integration details;
- an integrated **Smart Home** room scenario with three **emulated** temperature/humidity/energy devices, local EDTs, a composed room twin and synchronized Azure replicas.

Its reported roughly 153-ms cloud versus 5-ms edge observability delays describe its chosen platform/protocol/network setup. They are not independent physical-actuation measurements and not universal architecture constants. Its integrated scenario already motivates local/cloud cooperation. The remaining opportunity is a more controlled comparison, physical actuation/state-reference instrumentation, household cost and impairment/recovery behavior.

### Knebel, Wickboldt and de Freitas — explicit three-placement communication comparison

[Preprint DOI: 10.48550/arXiv.2012.06118](https://doi.org/10.48550/arXiv.2012.06118); initial December 2020 submission, revised May 2021 text inspected. The citation extension checked author and thesis sources: no final journal version was verified; the 2023 oil-and-gas survey is a distinct publication, not an established final version of this experiment. Recheck before final thesis submission.

The lead independently inspected §§4–6/Table 1. The three configurations place:

1. broker and twin in cloud;
2. broker in fog, twin in cloud;
3. broker and twin in fog.

Three KVM machines run on one physical server; source devices are emulated. `tc-netem` imposes different delay distributions. Cloud receives 2 vCPUs/4 GB versus 1 vCPU/1 GB each for fog/client. Scenario 1 imposes client100±10 ms; scenarios 2–3 impose client40±10 ms and fog20±5 ms. The v3 numerical extraction (7 May 2021) therefore changes resources and transport profiles alongside placement. The paper explicitly does **not** experiment with the reverse twin-to-device direction. Its own terminology distinguishes fog from edge; do not silently rename its fog nodes as physical home gateways.

Table 1 reports client-publish-to-twin-receive mean delays 182.45/84.43/66.08 ms for 1,000 messages, 64-byte payloads and **80-ms publication intervals**. The 80 ms is not the WAN impairment setting. That illustrated case is not the entire workload: §5.2 also varies source count, messages/source, publication interval and payload. These results establish a quantitative three-placement/workload precedent, not the proposed full action/cost/physical-state experiment. The imposed network profiles and broker queue settings are part of the result, not nuisance details to omit.

### Bellavista et al., 2024 — runtime/decomposition matters too

[DOI: 10.1016/j.future.2024.03.052](https://doi.org/10.1016/j.future.2024.03.052).

Abstract-level evidence describes cloud-provider/edge serverless and microservices implementations, with entanglement times in different orders of magnitude. Do **not** convert that into “edge is ten times faster”: runtime, packaging and execution model differ. The thesis should preserve functional behaviour and explicitly report the complete-configuration estimand: identical software does not remove hardware, runtime or resource confounding.

### Placement/freshness is already an active optimization field

Chukhno's social-DT placement studies ([2020](https://doi.org/10.3390/s20216181), [2022](https://doi.org/10.1109/JIOT.2022.3190737)) and Li's two 2024 papers ([service satisfaction](https://doi.org/10.1109/TNET.2023.3324704), [query services](https://doi.org/10.1109/TNET.2024.3395709)) prevent a broad “first DT placement/freshness comparison” claim. They mostly contribute models/algorithms and simulation or numerical evaluation. Chukhno's distance-based delays/computation exclusions and Li's AoI utility objective are not physical home state-error evidence.

**Proposed gap wording:**

> Existing work demonstrates edge DTs, edge/cloud integration in smart-home scenarios, and quantitative placement and synchronization trade-offs. Evidence remains limited for a functionally matched, physical smart-home comparison of edge-centric, cloud-centric and explicitly specified hybrid deployments that jointly measures command-to-observed-action latency, household ICT lifecycle cost, and information freshness together with physical-state error under controlled workload and WAN conditions.

“Evidence remains limited” is a provisional synthesis of this search, not a universal absence theorem. If database/citation searches uncover a matching study, reposition as replication/extension rather than protecting the gap through exclusion.

## 2. Smart-home and building papers supply different kinds of validity

### Thermal comfort: useful, but potentially a large modeling detour

Isiyaku et al. ([2026](https://doi.org/10.37965/jdmd.2026.1133)) is direct occupied-residential evidence. Its architecture combines ESP32 devices, CFD and MATLAB across window/heating scenarios. It should inform the measurement discussion, but not be copied uncritically:

- fast local-control and multi-minute CFD loops have different endpoints;
- spatial sensor/model agreement is not timestamped replica freshness;
- prediction-error percentages must not be mistaken for actual comfort compliance;
- sensing-setup affordability is not whole-system ICT TCO;
- nonsignificant Wilcoxon results are not proof of statistical equivalence;
- comfort and heating-energy benefits are not necessarily aligned.

Hosamo's study concerns two **non-residential** buildings, and Clausen's live classroom comparison uses different one-day baseline/MPC conditions. Clausen explicitly cannot quantify energy savings from the available metering. A damper proxy should not be promoted into a measured utility-bill saving. This is a useful example of restrained interpretation, not a reason to discard the paper.

Iqbal/Mirzabeigi ([2025](https://doi.org/10.3390/buildings15101584)) and ElArwady ([2024](https://doi.org/10.1016/j.dibe.2024.100480)) concern environmental forecasting/modeling. A **hybrid Prophet–LSTM model is not hybrid edge/cloud deployment**. Forecast accuracy does not establish that a current actuator-state replica is fresh. No measured MPC savings were verified for the Iqbal study.

Co-zyBench ([2024](https://doi.org/10.1109/PerCom59722.2024.10494430)) is a genuine building-DT benchmark precedent, with EnergyPlus/occupant co-simulation, different climates, discomfort/equality and energy outcomes. Its simulation synchronization and 30-minute occupant feedback do not measure wall-clock physical-state AoI. It offers workload/task-validity ideas, not a direct placement result.

### Alternative home uses

Bouchabou's ADL twin ([2023](https://doi.org/10.3390/s23177586)) validates synthetic smart-home behavior data against real activity data. The lead checked Tables 14/15 to resolve apparently conflicting accuracy extractions: one-to-one and many-to-one training setups have different results. This is behavioral/synthetic-data validity, not latency/cost placement evidence.

Asvadi's feasibility study ([2022](https://doi.org/10.1007/978-3-031-09593-1_2)) evaluates geometry/semantics and assistive-robot use. Its point-cloud error is **not cloud-computing deployment error**; live sensor integration is described as future work in the inspected text. Zdankin ([2022](https://doi.org/10.1109/ICDCS54860.2022.00070)) supplies an edge-DT/software-longevity perspective rather than the same evaluation outcome.

### Scenario recommendation

Use a small, safe, clearly bidirectional sensing/actuation scenario with **independent physical feedback**. A temperature/occupancy sensor plus low-voltage fan/light or window-position surrogate supports telemetry, commands and automated rules without demanding a new CFD model. A thermal scenario is still possible, but the current recommendation is one low-voltage light with independent optical observation. Compare specified deployment configurations, not new comfort predictors; hardware differences prevent claiming placement-only identification.

State why the artifact is a DT under the selected definition. A broker/dashboard alone is not automatically a defensible DT contribution, but adding heavyweight simulation only for the label can derail the approved evaluation. Settle this working definition with the supervisor.

## 3. RQ3 needs freshness and correctness, not one surrogate

Yates' AoI survey ([2021](https://doi.org/10.1109/JSAC.2021.3065072)) supplies source-timestamped age. Kaul ([2012](https://doi.org/10.1109/INFCOM.2012.6195689)) shows why minimizing delivery delay and optimizing age differ. The empirical design should capture source generation, arrival and state application separately.

The stronger conceptual warning comes from Sun ([2020](https://doi.org/10.1109/TIT.2019.2937336)), Ornee ([2021](https://doi.org/10.1109/TNET.2021.3078137)) and Champati ([2019](https://doi.org/10.1109/INFCOMW.2019.8845114)): error/age equivalence depends on source dynamics, information and sampling assumptions. Mean age is not universal fidelity. An unchanged door may be correctly represented with an old observation; a fresh noisy reading may be wrong.

Maatouk's AoII ([2020](https://doi.org/10.1109/TNET.2020.3005549), [2023](https://doi.org/10.1109/TWC.2022.3213227)) adds persistent wrongness. If adopted, declare the mismatch penalty and last-correct convention. Do not call time since last packet AoII.

A particularly relevant current source is Loubany, Itani and Sharafeddine ([2025](https://doi.org/10.1109/ACCESS.2025.3591589)), **From Age of Information to Age of Digital Twin: A Review on Synchronization Metrics for IoT Networks**. Its substantive abstract introduces Age of Digital Twin to represent synchronization gaps and formulates it for network scenarios. This should be a high-priority full-text follow-up. The formula was not available/read in this pass, so the thesis should not adopt an invented AoDT equation or treat it as a settled standard.

**Current minimal base metrics:** source-generation AoI for identifiable MCU-origin fields at named fixed-household views, independent binary physical/reported-state disagreement with coverage bounds, and command-to-reported-state convergence. Internal replica AoI requires separate clock/endpoint validation. Numeric MAE/RMSE is optional only with calibrated common-unit reference, not required for the initial lighting grounding. Separate desired/reported/physical state. Add AoII/AoDT only if the chosen formulation materially improves explanation; do not overload a master thesis with every proposed age metric.

## 4. RQ1 should test edge advantages, not assume them

EdgeBench and DeFog are non-DT studies, but offer concrete experimental templates. DeFog explicitly includes edge/cloud/hybrid configurations, CPU/network stress and repeated experiments. They also reveal why “end-to-end latency” can refer to storage completion, inference or another endpoint rather than physical actuation.

Ali-Eldin, Wang and Shenoy ([2021](https://doi.org/10.1145/3458817.3476142)) is a useful counterweight: edge queueing under constrained capacity/skewed load can offset lower network delay and produce **performance inversion**, including tail-latency inversion. The lead inspected the public preprint's relevant introduction, trace experiment and conclusion. Its title's “cost” is latency/queueing cost—not a monetary TCO model.

Consequently, a later full study should consider nominal workload, bursts/concurrency and bounded edge load as candidate robustness factors. The current reduced feasibility specification starts only with baseline/outage and defers those extra factors; it cannot establish behaviour under saturation. Report distributions, failures and interaction deadlines. Do not promise “hybrid will win”; it can add replication, authority and recovery overhead.

## 5. RQ2 is a distinctive opportunity if the boundary is explicit

The cost literature found here is mostly organizational cloud/local TCO: Martens ([2012](https://doi.org/10.1109/HICSS.2012.186)), Heinrich ([2023](https://doi.org/10.24251/HICSS.2023.703)) and Han ([2011](https://doi.org/10.6017/ital.v30i4.1871)). It supplies lifecycle structure, not current home prices or a direct household DT conclusion.

Keep four things separate:

1. CPU/RAM/network/energy resource consumption;
2. the household's attributable monetary outlay over a declared horizon;
3. the task's energy outcome, e.g. HVAC kWh;
4. optimization “cost” or expert-weighted business value.

Neither Zhang's delay/energy objective, Tang's platform/economic scoring, EdgeBench's rough provider estimate, nor Isiyaku's sensing-cost efficiency directly answers the proposal's household deployment-cost question.

Use hardware purchase/amortization assumptions, measured local idle/active power and a documented electricity tariff, cloud compute/storage/message/API/egress charges, retention and free-tier-expiry sensitivity. Model already-owned gateway versus dedicated purchase separately. Date the cloud region/currency/tax assumptions. No live provider tariff has been validated in this review; actual tariff snapshots belong to the later evaluation, not an invented present price table.

## 6. DSR and review methods: make the process auditable, not ceremonial

Peffers' six-step DSR method fits the approved proposal; distinguish **demonstration** from controlled **evaluation**. Hevner supplies the artifact/contribution framing. The literature review establishes requirements and uncertainty; experiments must still supply answers to RQ1–RQ4.

Kitchenham/Charters and Wohlin inform protocol, selection/extraction and citation snowballing. Webster/Watson support **concept-centric synthesis**, not an author-by-author list. Snyder supports matching the review method to a broad interdisciplinary topic. PRISMA-ScR is useful reporting guidance for a scoping map; it does not certify search completeness. PRISMA 2020 is not a conduct protocol or quality guarantee.

Kalibera/Jones informs uncertainty/repetition planning; Papadopoulos informs reproducible cloud evaluation. Use conservative variance/event-rate scenarios, independent-session/run planning and run-level intervals; a tiny pilot gives unstable inputs, not a reliable plug-in power estimate. A thousand correlated messages in one deployment run is not a thousand independent replications.

The present evidence map deliberately has no fabricated PRISMA diagram, exhaustive-search declaration or numeric quality ranking based on abstract-only sources. See [public search log](searches/public-search-log.md) and [screening/follow-up ledger](screening-and-follow-up.md).

## Research-grounding next steps, not instructions to build

1. Read Minerva's foundational synthesis and Picone §§6.2–6.3 with the extraction template beside them.
2. Fully extract Knebel and the 2025 synchronization review; compare exact definitions/endpoints against the proposed experiment.
3. Agree a minimal DT definition, explicit hybrid split and safe physical task with the supervisor.
4. Run university-database and forward-citation searches for near-duplicate 2025–2026 work; update the gap table even when results challenge novelty.
5. Specify the instrument/reference/clock validity evidence that a separately commissioned feasibility assessment would need. No pilot is performed in this task.
6. Prepare the common functional contract, analysis/cost ledger and human review gates; actual implementation, measurement and tariffs remain future work if the owner separately commissions them.

Current scope and detailed authority/endpoint/coverage limits are in the [evaluation grounding](evaluation-design.md); earlier broader suggestions are not an instruction to execute or expand a prototype.

The approved title and RQs can stay. The improved thesis story is: **a reproducible, physically grounded and household-cost-aware replication/extension of existing edge/cloud DT work**, with carefully defined consistency and conditional deployment recommendations.
