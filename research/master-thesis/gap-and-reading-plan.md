# Working gap and reading order

## Recommendation

Keep the approved research questions. Focus the contribution on **explicit deployment-configuration contrasts with matched functionality**, **household cost**, and **joint freshness/physical-state error**, rather than building the most elaborate possible comfort predictor. A simple but genuine bidirectional smart-home DT with observable physical actuation is easier to evaluate fairly than a new CFD/ML pipeline.

This is a recommendation derived from the screened literature, not a claim that one architecture is already best. The review supports the evaluation design; it cannot answer the empirical RQs before experiments exist.

## Gap falsification checklist

For each close primary study, ask:

1. Is the domain an occupied household or a credible residential testbed, rather than an office, factory, network or simulated generic IoT topology?
2. Is a live physical/digital link implemented, with actual command/actuation and feedback rather than only a model, visualization or synthetic twin?
3. Are all three edge/cloud/hybrid alternatives implemented with the same functional workload and comparable semantics?
4. Is hybrid placement specified by component and state authority?
5. Are command-to-observed-action latency and failure/deadline behavior measured?
6. Are device-state freshness and physical-state error both measured, rather than only prediction accuracy or packet delay?
7. Is monetary cost modeled for a private household, including attributable local hardware/power and actual cloud billing dimensions?
8. Are network conditions, repetitions and uncertainty reported well enough to interpret trade-offs?

A paper meeting these criteria is evidence against a broad novelty claim. Retain it and reposition the thesis as replication, extension or robustness testing. “Not reported in the sections inspected” is not proof that a paper never considers a dimension.

## Initial close-source map

| Source                                                             | Directness                                                                  | What it supports                                                                                                         | What it does not establish from inspected evidence                                                                                                                   |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minerva et al., 2020, `10.1109/JPROC.2020.2998530`                 | Conceptual DT foundation                                                    | Working definition, properties, functional architecture                                                                  | Matched household placement experiment                                                                                                                               |
| Picone et al., 2023, `10.1145/3573206`                             | **Very close: edge/cloud DT comparison and integrated Smart Home scenario** | Modular EDT implementation, Ditto/Azure comparisons, §6.3 synchronized local/cloud twins in a three-emulated-sensor room | Not a functionally matched three-arm physical-actuation/household-TCO/freshness-and-error experiment; do not claim no hybrid home DT or edge/cloud comparison exists |
| Isiyaku et al., 2026, `10.37965/jdmd.2026.1133`                    | Direct residential thermal DT                                               | Real sensor/actuator integration, separation of low-level and model loops, multi-KPI evaluation                          | Matched edge/cloud/hybrid evaluation; spatial accuracy is not freshness; deployment CE is not TCO                                                                    |
| Bouchabou et al., 2023, `10.3390/s23177586`                        | Home/ADL DT use case                                                        | Smart-home behavioral representation and ADL-related workload                                                            | Do not infer command-to-actuator feedback or placement comparison from application title                                                                             |
| Mishra and Alanezi, SEC '23/online 2024, `10.1145/3583740.3626807` | Scalable edge architecture                                                  | Potentially close placement/scalability source requiring targeted review                                                 | Title alone does not show building-domain or residential evidence                                                                                                    |
| Hosamo et al., 2023, `10.1016/j.enbuild.2023.112992`               | Adjacent non-residential building DT                                        | Comfort/BIM/live-data and maintenance methods                                                                            | Household economics or architecture placement effect                                                                                                                 |
| Al-Dabbagh, 2026, `10.31436/ijpcc.v12i1.622`                       | Home IoT, not demonstrated DT                                               | Simulated edge-enabled versus cloud network/resource comparison                                                          | Physical three-arm DT experiment or source-independent state-error measurement                                                                                       |
| Psarommatis and May, 2022/2023, `10.1080/00207543.2022.2139005`    | DT evaluation method                                                        | Accuracy/time and their variability                                                                                      | International standard, household TCO, or automatic equivalence of model time and E2E action latency                                                                 |
| Raza et al., 2025, `10.1016/j.comcom.2025.108144`                  | Network-DT survey                                                           | Continuum modeling and stakeholder/resource representation                                                               | Primary empirical evidence for home deployment outcomes                                                                                                              |

The additional evidence matrix and search reports expand this map. It is not a completed proof of absence.

## Reading order

### First pass: understand the actual thesis problem

1. Finish Minerva's foundational-property synthesis and architecture sections. Produce a half-page artifact definition, not a chapter-length historical summary.
2. Read Picone's architecture, experimental setup, baselines and limitations. Extract component boundaries suitable for relocation.
3. Read Isiyaku's architecture, KPI definitions and full-loop timing. Write down precisely which measurements can and cannot be reused.
4. Read the closest verified three-placement comparison found by the search, even if industrial, and identify which controls transfer to homes.
5. Read a freshness/AoI survey and a DT-specific synchronization study. Draft sensor and actuator error definitions with independent ground truth.

### Second pass: sharpen scope and methods

6. Read Bouchabou and the scalable edge architecture for alternative home/IoT workloads and twin composition.
7. Read the smart-home edge/cloud comparison and a reproducible edge/cloud benchmark/testbed paper for network/workload factors.
8. Read Psarommatis/May to separate model quality from runtime response and include variability.
9. Read the selected DSR methodology and evaluation guidance. Map artifact requirements and experiments to RQ1–RQ4.
10. Use building/IoT/security surveys for backward/forward snowballing and context, not as substitutes for primary-study evidence.

Do not read every survey linearly before extracting any primary evidence. For each paper, record: its claim, study design, directly measured outcomes, limits, and the exact place it affects the thesis.

## Next review iteration

- Re-run the query families in IEEE Xplore, ACM DL and at least one broad citation database available through the university; export bibliographic records and preserve the actual search strings and result counts.
- Search 2025–2026 specifically for near-duplicate comparative experiments. Record the search date because this is a rapidly changing field.
- Forward-citation chase Picone, Minerva, the closest residential DT and the closest quantitative placement comparison.
- Fully extract the highest-priority primary studies; fill unknown hardware, network, repetitions and latency endpoint fields rather than guessing.
- Resolve conflicting result claims and online/issue dates against publisher full text.
- Discuss the actual twin definition and a simple safe actuation scenario with the supervisor before buying hardware or choosing a managed cloud DT platform.

## Citation-extension update — 2026-11-21

The working gap is narrower after snowballing. Read the [round report](snowballing-round-1.md) before using any absence claim from the initial synthesis.

1. Obtain lawful full text for **UniTwin comparative benchmark L080**, DOI 10.1109/ACCESS.2025.3619153. Its abstract already names sensor/actuator feedback, response/synchronization metrics and resource cost. Extract hardware, placements, exact timing endpoint, pricing denomination and fairness before deciding what remains novel.
2. Read **Famakinwa L097** for residential first-arrival latency versus record age, polling/reporting configuration and clock-misalignment exclusions; **Stogia L098** for household upfront/scaling estimates and their limitations; **Wang L099** for actual household deployment precedent.
3. Inspect full methods of **trace-alignment fidelity L073** and **entanglement-aware middleware L081**, then decide which correspondence concepts can be operationalized without concealing lag. Preserve simple interpretable freshness and independent physical-error endpoints.
4. Resolve the high-priority entanglement-benchmark and event-triggered edge–cloud TinyML titles (DOIs10.1016/j.future.2026.108808 and 10.1016/j.future.2026.108853). Their abstracts/results and online-publication dates remain unverified; neither inclusion as empirical evidence nor substantive exclusion is justified yet.
5. If those findings leave important questions open, justify a second citation frontier, particularly household cost and benchmark methods. This first round did not recursively expand new inclusions or establish citation saturation.

Avoid claiming that household DTs, residential temporal-fidelity measurements, three-placement comparisons or upfront-cost estimates do not exist. The defensible **working**, not conclusively established, gap concerns their joint measurement under functionally matched placements in a physical household, with lifetime ICT monetary cost and independently observed state correctness.

## Contrasted gap and decision — 2026-11-24

### Defensible contribution statement

> A future thesis artifact, if separately commissioned, would implement and quantitatively evaluate the same bidirectional, stateful smart-home lighting application under edge-centric, cloud-centric and explicitly component-specified hybrid deployment. From a fixed household observer, it will measure command-to-independently-observed physical action, attributable household lifecycle ICT monetary cost, source-based data freshness and independent physical/digital state disagreement under declared workloads and WAN conditions. The contribution is a controlled, auditable empirical extension/replication of existing DT placement and residential evaluation work—not the first home twin, smart-light actuator, hybrid architecture, freshness metric or edge/cloud comparison.

**Working evidence gap:** the reviewed evidence does not yet establish a jointly auditable answer to that particular comparison under a common functional contract and stated household cost horizon. This is a scoped evidence/design motivation, not proof of absence or automatic scientific novelty from combining four metrics. UniTwin and Bellavista primary methods remain unresolved; a matching predecessor should change the contribution to replication, robustness, endpoint validation or changed household assumptions. A useful master-thesis result need not be a first-ever architecture.

The [recheck notes](notes/seed-critical-reading.md#closest-source-rechecks--2026-11-24) contain primary locators, version information and access limitations. The table distinguishes verified inspected evidence from unanswered extraction questions.

| Closest source / read depth                                               | Placements, physicality and fairness                                                                                                                                                    | Timing endpoint established                                                                                                       | Household monetary cost                                                                        | Freshness and independent state reference                                                                           | Consequence                                                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Picone L033; targeted primary §§4.3–7                                     | Real Hue/IKEA lighting response tests; local EDT/Ditto framework contrast; EDT/Azure comparison moves the consumer; integrated room has three emulated sensors and local/cloud replicas | Incoming/outgoing message/observability and sensing/actuation response; independent optical completion not established            | CPU/heap/integration overhead; lifecycle cash boundary not established in inspected evaluation | Shadowing/synchronization implemented; joint time-weighted age and independent physical-state error not established | Replicate/extend; cannot claim no actuation, no integrated home twin or no edge/cloud comparison                        |
| Knebel L026; targeted primary preprint                                    | Three broker/twin placements; same-host KVM/emulation, unequal CPU/RAM and scenario-specific netem; not a physical household comparison                                                 | Client publish → twin receipt; quoted means one 1,000/64-byte/80-ms-interval case; broader source/rate/payload sweeps also tested | No household cash evaluation extracted                                                         | No independently observed device-state error extracted                                                              | Three-placement evaluation already exists; extend endpoints and physical/household setting                              |
| UniTwin L080; substantive abstract only                                   | Four named DT frameworks and sensor/actuator feedback; component matching and physicality unresolved                                                                                    | Synchronization/event response named; exact boundaries **unknown**                                                                | Resource-utilization cost named; currency/horizon **unknown**                                  | Synchronization named; independent reference/age definition **unknown**                                             | Highest-priority novelty challenge; do not infer missing outcomes from inaccessible methods                             |
| Bellavista L032; substantive abstract only                                | Two serverless implementations and microservices across cloud-to-edge; implementation effects may differ from placement; details **unknown**                                            | Entanglement timeliness reported in abstract; exact physical endpoint **unknown**                                                 | Denomination/horizon **unknown**                                                               | Entanglement evaluated; independent physical correctness **unknown**                                                | Competing implementation/evaluation work; primary access still needed                                                   |
| Famakinwa L097; targeted primary, v1/latest equality checked at retrieval | One residential building, three physical environmental nodes, 21 days; cloud-only and no closed-loop control                                                                            | Device timestamp → first polling retrieval; overall median 33 s/p95 61 s                                                          | Household TCO not established                                                                  | First arrival versus retrieved-record age distinguished; not an independent physical-state error measure            | Residential temporal evaluation already exists; refine clock/observer/duplicate accounting, not claim freshness novelty |
| Stogia L098; targeted primary §5.4/Tables 4–5/§5.5                        | Home-energy framework with described bidirectional device interaction; deployment/scaling scenarios, not a matched three-arm trial                                                      | Setup/deployment time is not synchronization/action latency                                                                       | Explicit household upfront/model/setup estimates; recurring lifecycle boundary not established | No numeric sync comparison or independent live-state error established in inspected assessment                      | Household monetary evaluation already exists; extend horizon/attribution, audit totals                                  |
| Isiyaku; targeted primary, earlier seed review retained                   | Physical residential sensing/control with rapid local and slow CFD/supervisory loops, not matched placements                                                                            | Low-level actuation versus full 6–7 min DT cycle must remain separate                                                             | Sensing/reference hardware and energy/deployment indicator, not household ICT TCO              | Spatial/prediction accuracy is not current-state freshness/error                                                    | Reuse timescale separation, not its endpoints or equivalence inference uncritically                                     |

**No cross-paper ranking:** the milliseconds, seconds, prediction errors and cost figures above have different origins, clocks, workloads and boundaries. Their purpose is to contrast study coverage, not compute a pooled architecture winner. Message counts and 21 days of records are not independent household replications.

### What would challenge or falsify the framing?

1. A prior primary study with matched code/function, fixed household observer, three explicit placements, independent action/state reference and lifecycle cost would remove the claimed coverage gap. Cite it prominently and specify the replication/robustness extension.
2. Failure to implement identical S/C semantics or to prevent hidden local cloud control defeats a placement interpretation. Rebuild or label the comparison as an implementation bundle.
3. A clock/reference uncertainty interval as large as the claimed effect defeats the precision claim. Improve acquisition or report unresolved differences; do not clean away negative timings without an audit.
4. A minimal lighting artifact rejected by the supervisor's DT definition defeats that artifact justification. Agree the working definition before full implementation, without turning the thesis into an unrelated predictor project.
5. Reversals under reasonable shared-gateway, tariff or lifetime assumptions defeat a universal cost recommendation. Report conditional results and sensitivity rather than choosing a favourable accounting boundary.
6. Equal edge/hybrid manual paths, no meaningful differences, failed actions or a dominated hybrid remain legitimate findings. Do not redesign the workload retrospectively to guarantee an interesting winner.

### Decision and next gate

Retain the **one-light, S/C matched design and instrumentation-first pilot specification as a research-grounding recommendation**. Building, deploying or running a prototype is outside this task. It keeps the approved RQs manageable and makes a genuine supervisory/fast-control hybrid testable. See [evaluation design](evaluation-design.md) for exact endpoints, component authority, event schema, accounting and pilot gates. Actual hardware, spending, safety, thresholds and the working DT definition require owner/supervisor agreement before execution.

Deep-read access is not complete merely because a download was attempted. Maintain the reading queue for UniTwin/Bellavista, entanglement middleware/benchmark and the edge–cloud TinyML study. There is no new citation-saturation claim. The present phase adds design and critical rechecks to the existing PR; it does not add bibliographic records or rewrite historical search dates.
