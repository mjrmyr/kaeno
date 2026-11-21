# Citation snowballing — round 1 results

**Retrieval/extension date: 2026-11-21 UTC.** The earlier evidence map was dated 2026-11-20; that is not the date of these citation queries. This extension responds to the owner's request to broaden the review through backward references and forward citations and document that procedure. It follows the practical principles of Wohlin (2014), already retained as L055, without claiming a completed systematic review.

Read alongside the [procedure and seed rationale](snowballing-process.md), [seed/query manifest](searches/snowball-round-1-seeds.json), [edge ledger](searches/snowball-round-1-edges.csv), [deduplicated candidate ledger](searches/snowball-round-1-candidates.csv) and [source notes](paper-notes.md).

## What was actually searched

| Seed                     | Indexed backward IDs |        Manuscript-only supplements | Forward aggregate in seed | Exact forward-filter results |
| ------------------------ | -------------------: | ---------------------------------: | ------------------------: | ---------------------------: |
| Picone 2023              |                   58 |                                  — |                        86 |                           83 |
| Bellavista 2024          |                   56 |                                  — |                        46 |                           45 |
| Knebel, arXiv 2012.06118 |                   32 |                                  3 |                        31 |                           29 |
| Isiyaku 2026             |                    0 | 39 bibliography entries / 37 works |                         4 |                            4 |
| Loubany 2025             |                  115 |                                  — |                        21 |                           21 |
| Minerva 2020             |                  270 |       No complete manuscript audit |                       998 |             **Not searched** |

For the five focused seeds, each exact OpenAlex `cites:<work-id>` query returned fewer than 100 results, exhausting the matching set on page 1. Isiyaku also received an explicit empty-page-2 check by the worker. Differences between `cited_by_count` and actual filter counts are recorded, not silently replaced or explained by an invented cause. Minerva's large, broad forward set was intentionally outside this round; it was not sampled and then represented as completely searched.

The lead repeated the architecture/comparison citation queries to obtain structured integration data from isolated worker environments. Their counts matched the workers' results. These repeats are not separate discovery rounds. The manifest distinguishes preserved query records from batch parameters reconstructed from the preserved seed reference-ID arrays and executed script. A reconstructed URL is not presented as a recovered timestamped HTTP log.

### Reconciliation: edges are not papers

- **755 raw citation-edge entries:** 713 OpenAlex edges and 42 manuscript-only entries.
- **754 entries have a resolved title.** One Minerva reference ID returned 404; no title screening was possible for that entry.
- **716 deduplicated discovery entities**, including that unresolved ID, using canonical index IDs, normalized DOI and title matching. This is an audit count of candidate keys, **not 716 verified studies or substantive readings**. Incorrect edition resolution and a known book-review mislink remain flagged.
- Within these keys, **16 already belonged to the initial 67-source corpus**. They were not imported again.
- **32 sources were selected for the evidence map:** **9 targeted-full-text** and **23 substantive-abstract**. There was no target number; selection was based on household relevance, close comparisons or distinct measurement/design contributions.
- The map now contains **99 references**: **40 targeted-full-text, 58 substantive-abstract and one metadata-only background record**. These include surveys, definitions, methods, preprints and a thesis, not 99 direct experiments.

All resolved candidate titles were screened. The edge ledger preserves repeated routes to the same source; the candidate ledger consolidates those routes and decisions. Source-level evidence depth in the ledgers is the deepest actual inspection in this extension, not a claim that the source was reread independently for each incoming edge. Initial-corpus duplicates can be recognized at title depth without rereading; the matrix retains their earlier evidence depth. Bibliography-only/title decisions are not full-text exclusions. Some non-selected sources were inspected more deeply, including two useful false positives discussed below; the retained-source counts are deliberately not an inflated total of every lookup or partial read.

Minerva's 270 indexed reference IDs yielded 268 distinct canonical work records after alias resolution: one requested ID was unavailable and one mapped to an already returned canonical ID. DOI/title reconciliation can merge additional duplicate metadata. Isiyaku bibliography entries 20/37 and 30/32 repeat the same DOIs. Picone/Bellavista together produce 242 edges but 232 distinct index work IDs. KTWIN therefore has real forward provenance from both seeds, not two separate-study counts.

## Findings that change the review

### 1. Framework comparison is an even weaker novelty claim

**UniTwin comparative benchmark, L080, DOI `10.1109/ACCESS.2025.3619153`** compares UniTwin, Azure Digital Twins, WLDT and Eclipse Ditto. Its substantive abstract explicitly names sensor/actuator feedback, synchronization latency, event response time, throughput, availability, scaling and resource-utilization cost. This is a high-priority challenge to broad claims that quantitative DT framework comparison is missing.

However, its full text was unavailable through the inspected public route. The review has **not verified** physical command-to-action measurement, currency denomination, household cost boundary or placement-controlled experimental fairness. Those are unresolved questions, not demonstrated omissions. Do not assert the thesis gap as established until this paper's methods/results are checked through a lawful full-text route.

**Loghin et al., L090**, also explicitly compare cloud-only, edge-only and hybrid processing using analytical modelling validated by representative hardware measurements. This is not a household DT study, but further rules out a claim that three-placement performance comparison itself is new.

### 2. Residential temporal-fidelity experiments already exist

**Famakinwa et al., L097, DOI `10.21203/rs.3.rs-10715002/v1`**, is a 2026 preprint on a residential LoRaWAN–cloud–Unity DT. Its targeted full text reports three sensor nodes, one building, 21 days and 9,997 filtered measurements. It separates:

- first-arrival latency, defined as `t_poll − t_device`, with reported medians around 31–33 seconds and a 95th percentile near 60 seconds;
- retrieved-record age, whose median is around 300 seconds;
- reporting reliability and repeated retrieval of the same cloud record.

Reporting every 600 seconds and polling every 60 seconds help explain why these quantities differ. They are not actuator response times or pure network-delay estimates. Twenty-four latency outliers were excluded, including 22 negative values attributed to timestamp misalignment; this is directly relevant to clock-validity and exclusion-policy design.

The paper explicitly excludes closed-loop actuation, predictive simulation and bidirectional operational control, and states that its evaluation is cloud-centred rather than an edge/hybrid placement comparison. It does not establish an independent physical–virtual state-error measure or household TCO. Nevertheless, it is an important prior residential freshness experiment: **“no residential DT freshness evidence” is no longer a defensible gap claim**.

### 3. Household deployment-cost evidence is not absent

**Stogia et al., L098, DOI `10.3390/app142411834`**, supplies home-energy DT implementation, deployment/scaling and upfront-cost estimates. Full-text §5.4 and Tables 4–5 estimate approximately EUR180 of hardware per household for a shared/standardized approach versus approximately EUR300 for a custom approach, with different setup/modelling assumptions.

The 50-household deployment-time/memory comparisons are **scenarios**, not a randomized 50-home deployment trial. Cost arithmetic/model granularity is imperfect; the notes retain that caveat instead of treating the scenario totals as audited costs. Setup duration is not synchronization latency, and the inspected tables do not supply a numerical synchronization-latency result despite surrounding prose discussing it.

No recurring-cloud-charge, maintenance, tariff or lifetime-horizon accounting was established in the inspected sections. This narrows the cost gap to **attributable household ICT TCO under explicitly matched placements**, rather than absence of any household cost estimates.

**Wang et al., L099**, additionally report an aging-in-place DT deployed in two homes for two months, using ZigBee, a Raspberry Pi redirector and cloud/MySQL infrastructure. It adds real household architecture precedent, not a controlled placement/TCO result.

### 4. State alignment has multiple existing measurement traditions

Newly retained sources include specification-based state replication (L070), plant/simulation synchronization under drift (L071), snapshot-equivalence/trace-alignment fidelity (L073), synchronization-versus-bias-cost optimization (L074), ODTE timeliness/completeness (L076), processed-status age (L077) and semantic Age of Staleness (L078). These are distinct concepts; the review does not merge their labels into one universal “DT accuracy” metric.

The trace-alignment paper is abstract-screened, not full-text verified. As a thesis-design recommendation, report unaligned physical timing separately so permitted trace alignment does not conceal actionable lag. Age of Staleness concerns when the **current estimated value** last matched the source; it should not be casually equated with the duration of an incorrect-estimation episode or another metric sharing the abbreviation AoS.

Abdullahi et al. (L094) compare centralized/distributed wind-turbine DT architectures with historical SCADA replay and predictive RMSE/MAE/R². Their full text explicitly does not discuss computational latency in detail; envisioned cloud savings are not measured household TCO. Prediction error against recorded data is not automatically live physical-state tracking error.

### 5. Infrastructure state and resource savings need explicit boundaries

**KTWIN (L084)** evaluates autoscaling on a physical compute cluster with container-based/simulated city-device workloads. Its CPU/memory and response-time evidence is useful, but allocated-resource savings are not observed household currency charges; edge deployment is future work in the inspected conclusion.

**EDGELESS (L086)** provides physical computing-node experiments for local/remote function state and migration. Application-function state is not independently observed physical-device truth. Its underloaded LAN and stress-migration workloads also constrain transfer to home IoT.

Stateful DT migration (L087), MQTT continuity (L088), entanglement-aware middleware (L081) and ActSyncDT (L083) supply useful state-authority/recovery and synchronization precedents. Their retained claims remain abstract-level where full text was inaccessible. In particular, healthcare “low cost” tied to communication overhead is not monetary household TCO.

## Important non-inclusions and unresolved leads

- **Distributed Digital Twins as Proxies**, DOI `10.1109/ACCESS.2023.3340132`: full-text inspection found that the measured time is DT instantiation/integration on a laptop, despite the robot/conveyor use case. It is not command-to-physical-action evidence and was not added as a target quantitative comparator.
- **IoT interoperability framework for smart home**, DOI `10.1007/s10586-024-04268-y`: the publisher abstract describes dataset simulation/classification. Its reported temporal delay is not independently observed household actuation.
- The related **Isiyaku radiator study**, DOI `10.37965/jdmd.2026.1308`, was read as thermal/control context. It is the same research programme, not independent whole-house placement replication; it was not added merely to increase the source count.
- High-priority **pending access/date verification**: `10.1016/j.future.2026.108808` (enhanced entanglement/reference benchmarking) and `10.1016/j.future.2026.108853` (event-triggered edge–cloud TinyML). No substantive abstract was found in the inspected services. Crossref lists March 2027 issues and September 2026 creation dates but no published-online date; DOI year alone does not settle publication timing. Titles alone do not establish their results.
- Further access-limited leads include hybrid modular middleware `10.1109/MIC.2026.3688189`, hierarchical DT framework `10.2139/ssrn.5244266`, safety-critical DT-assisted offloading survey `10.1016/j.jnca.2024.104024`, heterogeneous-device integration `10.1007/978-3-032-36030-4_10`, and the service-chaining paper `10.1016/j.future.2024.04.025`. They remain unassessed at the required depth, not substantively disproved.

## Index and version discipline

- Isiyaku has **zero OpenAlex indexed references** and no usable Crossref reference array, yet its public 24-page paper has **39 numbered references**. Those were recovered from printed pages 23–24.
- Knebel's public v3 manuscript has **35 references**, compared with 32 indexed IDs. Kim's computing-hierarchy chapter, MQTT 5.0 and NetEm were recovered as manuscript-only entries. The index maps its cited Kopetz 2011 textbook to a 1997 book-review DOI; the ledger flags that false linkage.
- The Knebel seed remains arXiv 2012.06118, initially submitted 11 December 2020 and revised 7 May 2021. No final journal version was verified. DOI `10.1016/j.cie.2023.109363` is a distinct oil-and-gas survey, not an established final version of the seed. The 2024 thesis (L093) distinguishes these outputs.
- Preserve the seed's correct timing interpretation: **80ms is the publication interval**, not injected WAN latency. Table 1 concerns client-to-twin messages, not physical actuation. The v3 hardware section separately specifies the tc-netem delays.
- Minerva's current index graph includes apparent later editions/versions and DOI inconsistencies. Important selected backward links were checked in its actual bibliography; unverified index links remain discovery evidence, not asserted exact citations of later papers by a 2020 publication.

## Iteration boundary and remaining work

This was **one citation-expansion round** from the six justified seeds and selected directions. Newly included sources were not recursively expanded. Full-text follow-up and bibliographic/version checks are not a hidden second citation round.

There is no claim of citation saturation, exhaustive literature coverage or worldwide absence of a gap-closing study. Immediate next steps are lawful full-text inspection of the UniTwin benchmark and the closest access-limited hybrid/entanglement work, then a justified second frontier if those change the gap. Household-cost and non-DT benchmark citation chains remain underexpanded, and university-database searches remain useful. The defensible working contribution is a **placement-controlled physical household experiment with separately defined actuation timing, lifetime ICT monetary cost, freshness and independently observed state error**, not the invention of DT framework comparison or residential temporal fidelity.

## Synchronization and validation

All 32 additions were DOI/title-deduplicated against a fresh 152-entry top-level Zotero inventory before writing. All were new to that inventory. The write responses reported no failures; a fresh root read confirmed all 99 expected bibliographic keys and no duplicate normalized DOI. Thirty-two original paraphrased research notes were added as children. Existing owner records and their bibliographic fields were preserved. The new round subcollection is `8RP48ITX`; the six earlier thematic subcollections remain in use. See [Zotero sync](zotero-sync.md) for cumulative counts and verification.
