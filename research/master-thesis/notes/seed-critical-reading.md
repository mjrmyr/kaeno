# Critical reading of the proposal seeds

Evidence date: 2026-11-20 UTC. These are targeted full-text readings, not claims that every page or cited reference has been read. Zotero keys identify existing owner records. No private annotations are reproduced verbatim here.

## Minerva, Lee and Crespi (2020)

**Digital Twin in the IoT Context: A Survey on Technical Features, Scenarios, and Architectural Models.** Proceedings of the IEEE. DOI: https://doi.org/10.1109/JPROC.2020.2998530. Zotero: `3BR3YZU4`; attachment `7FBA5I7D`.

Read abstract, the owner's 25 highlight records (PDF labels 15–18), foundational-property synthesis and architectural framework passages in indexed submitted-version text. The manuscript page labels are not necessarily final journal pagination.

The highlighted themes are representation and context, reflection/entanglement, composition, recoverability/history, and augmentation; also ownership, servitization and predictability. Use these to define the artifact, not to require every optional DT capability. The paper's foundational synthesis identifies reflection/mirroring, virtualization, entanglement, representativeness and contextualization in space/time; other properties enrich the DT. Its architectural discussion explicitly spans terminals, edge and cloud. It is a conceptual foundation, not a controlled three-placement smart-home experiment.

**Thesis use:** specify physical/logical identity, timestamped state and observation provenance, sensor-to-twin updates, command-to-physical interaction and recovery behavior. A useful minimal artifact is an operational stateful twin with a defined physical counterpart, not simply a dashboard. State clearly whether prediction/simulation is implemented; definitions vary, so do not assert that the literature universally accepts one minimal definition.

**Reading decision:** finish the foundational-property synthesis and architecture sections first. Do not delay the empirical review until every historical definition and industrial scenario has been read.

## Isiyaku, Aderibigbe, Mishra and Gaur (2026)

**Performance Evaluation of Smart Home Digital Twins: A Thermal Comfort Case Study.** Journal of Dynamics, Monitoring and Diagnostics, 5(1), 1–24. DOI: https://doi.org/10.37965/jdmd.2026.1133. Zotero: `AEJAEZE5`; attachment `LIK29NDE`.

Read methodology, architecture, KPI definitions/Table II, synchronization/latency passages, results on cost efficiency and statistical testing, discussion and conclusion. Room-scale occupied-residential thermal-comfort case study using ESP32 sensing/actuation, ANSYS Fluent CFD and MATLAB supervisory processing, eight window/heating scenarios. The architecture separates rapid low-level action from much slower simulation updates. It does **not** establish a matched edge/cloud/hybrid comparison.

### Do not conflate its reported endpoints

- Text reports wireless/communication or low-level times around 0.042 s and an approximately 0.2 s acquisition/actuation figure, alongside low-level thresholds of ≤5 s; these refer to different described quantities.
- The full DT cycle including CFD, PMV/PPD and decision-making averages **6–7 minutes**. Read the corresponding pipeline before quoting any latency number. Do not present a fast local control figure as full DT-loop latency.
- The local-to-global accuracy ratio assesses sensor/model spatial agreement. It is not Age of Information and is not sufficient evidence of a fresh replicated actuator state.
- Table II defines cost efficiency as energy saving (%) divided by deployment cost (£). Its earlier KPI table calls this an initial deployment indicator rather than a lifecycle measure. Results compare a £207.90 local sensing setup with a £1800 manufactured reference. This is not a cloud billing/local-hardware TCO comparison. There is also wording about annualized savings; resolve units before reusing its formula.
- Do not conflate **PPD prediction MAE below 10%** with actual occupant **PPD below 10%**. Check the comfort and prediction-error tables separately; the abstract's compliance wording must not be repeated without checking its denominator and meaning. Heating scenarios can have negative reported energy savings, so the paper does not establish unconditional energy savings.
- The paper interprets nonsignificant Wilcoxon comparisons as equivalence. A failure to reject a difference is **not** a statistical equivalence test. Do not copy that inference; use explicit equivalence margins and an appropriate method if equivalence matters.
- The abstract and results need careful reconciliation: the abstract mentions p > 0.05 in 53% of cases, while the results say 17/32 (53%) were significant. Record this ambiguity rather than using the percentage as validated reliability evidence.

**Thesis use:** excellent near-domain seed for a critical comparison table and for separating observation, low-level control and supervisory-model timescales. Less suitable as the latency/TCO measurement template without adaptation.

## Psarommatis and May (online 2022; issue 2023)

**A standardized approach for measuring the performance and flexibility of digital twins.** International Journal of Production Research 61(20), 6923–6938. DOI: https://doi.org/10.1080/00207543.2022.2139005. Zotero: `47SWQAS4`.

Read introduction and performance-measurement section, KPI table and procedure. Its four operational dimensions are accuracy, accuracy variance, response time and response-time variance; DTflex is a distinct flexibility indicator. This is a proposed method in a manufacturing context, **not a ratified international standard**, and the title should not be paraphrased as one. Model computational response time is not automatically command-to-physical-action end-to-end latency.

**Thesis use:** justify evaluating both timeliness and accuracy, including variability. Use physical-unit error and latency quantiles in the thesis; do not substitute DTflex for the actual RQs or collapse all metrics into an unexplained score. Investigate whether a relative-error definition is meaningful around zero-valued temperatures/state changes before adopting it.

## Hosamo et al. (2023)

**Improving building occupant comfort through a digital twin approach: A Bayesian network model and predictive maintenance method.** Energy and Buildings. DOI: https://doi.org/10.1016/j.enbuild.2023.112992. Zotero: `XWDSLYA5`.

Abstract and available full text inspected for domain and scope. Two **non-residential Norwegian buildings**, BIM/live sensors/occupant feedback and probabilistic comfort assessment/predictive maintenance. Useful building-DT evidence; do not label it a household placement comparison. Predictive-maintenance classifier accuracy/speed does not quantify edge/cloud state synchronization.

## Al-Dabbagh (2026)

**Integrating Edge Computing with Internet of Things Systems for Smart Homes.** International Journal on Perceptive and Cognitive Computing 12(1). DOI: https://doi.org/10.31436/ijpcc.v12i1.622. Zotero: `Q84BJNXF`.

Targeted full text: abstract, introduction, architecture description and related work. Compares cloud-only and edge-enabled home IoT through OMNeT++ simulations with latency, bandwidth, CPU use and delivery ratio. The described edge-enabled architecture still includes cloud analytics/history, illustrating why names such as “edge” do not define a unique placement. No basis here to equate it with a physically measured bidirectional DT three-arm experiment. Extract simulator assumptions and independent runs before quoting effect sizes.

## Bibliographic repairs to carry into the thesis

- Minerva paper has **three authors: Roberto Minerva, Gyu Myoung Lee, Noel Crespi**.
- The Zotero record for DOI `10.1109/COMST.2023.3297395` is **Xu, Wu, Pan, Guan and Guizani**, not Khan et al. Verify whether the proposal intended a different paper; do not silently cite Khan for that DOI.
- Wang et al.'s DOI `10.1109/JIOT.2023.3263909` identifies an **IEEE Internet of Things Journal** paper. IoDT describes the subject, not the publication venue.
- Jeremiah et al.'s DOI `10.1016/j.sysarc.2024.103120` is in **Journal of Systems Architecture**; ScienceDirect is the publisher platform, not a journal.
- Arowoiya et al. DOI `10.1016/j.enbenv.2023.05.004` has a 2023 online/2024 issue distinction. Preserve both when resolving year metadata.
- The scalable-edge title resolves to DOI `10.1145/3583740.3626807`, SEC '23, pp. 325–329, existing Zotero `54ZX9AQJ`. **Author-order conflict:** Crossref lists Shivakant Mishra then Khaled Alanezi; the indexed owner PDF lists Alanezi then Mishra. Crossref gives December 2023 print/event metadata and August 2024 online publication. Resolve the publisher/version conflict before final citation, rather than declaring the proposal's order wrong. The lead subsequently inspected the short paper: “Building” means **constructing twins**, not twins of buildings; the implementation is general Arduino sensing/anomaly detection, not a residential/building-domain application.

## Picone, Mamei and Zambonelli (2023): closest seed, not just background

**A Flexible and Modular Architecture for Edge Digital Twin: Implementation and Evaluation.** ACM Transactions on Internet of Things, 4(1), article 8. DOI: https://doi.org/10.1145/3573206. Zotero `WCQVJF4Q`.

Targeted full-text reading: core architecture, experimental hardware/setup passages, §6.2 cloud comparison, all of §6.3 integrated scenario, §7 discussion and limitations. This paper should be a first-priority full reading, alongside Minerva.

- Implements modular EDTs with representativeness/contextualization, shadowing, augmentation, observability and composition. Evaluates startup, protocol delays, resources, constrained hardware and comparisons with Ditto and Azure.
- The Ditto comparison is local-edge versus local-edge, not a cloud comparison. Different frameworks and adapter/protocol paths can confound a pure placement inference.
- The Azure comparison reports average observability delay around **153 ms (SD 65 ms)** versus **5 ms (reported variation 0.7 ms)** for edge, under its local Wi-Fi/European Azure/Gigabit fiber setup. These are not universal latency constants, and should not be reported as independent physical actuation time.
- §6.3 explicitly implements a **Smart Home edge/cloud integrated scenario**: three **emulated** temperature, humidity and energy devices using MQTT, HTTP and CoAP; local per-device EDTs; a composed room EDT; Azure adapters and synchronized cloud DT replicas. Two consumer applications interact with local/cloud twins. It confirms prior delay measurements and measures adapter/startup/integration phases. Do not describe the three emulated sensors as three independently measured physical actuators.
- The discussion expressly calls the integrated evaluation initial and limited, with unreliable-link/networking extensions among future work. It supports the thesis's realistic WAN/recovery experiment rather than proving such behavior already evaluated comprehensively.

**Consequence for novelty:** “Nobody compared edge/cloud twins” and “no hybrid smart-home DT exists” are untenable. The candidate contribution must be narrower: matched deployments and user perspective, explicit action confirmation, household monetary horizon, freshness plus physical state error, controlled workload/WAN conditions. A replication/extension of Picone is an intellectually honest and potentially strong master-thesis framing.

## Bouchabou et al. (2023): cross-check of seemingly conflicting results

**A Smart Home Digital Twin to Support the Recognition of Activities of Daily Living.** Sensors 23(17), 7586. DOI https://doi.org/10.3390/s23177586. Independently retrieved Europe PMC XML for `PMC10490763` and inspected experiment tables after two screening notes reported different accuracy triplets.

Both triplets exist, but refer to **different Experiment 3 training setups**:

- Table 14, **one-to-one**: subject S9/S7/S3 accuracies 71.43%, 78.38%, 57.14%.
- Table 15, **many-to-one**: 79.59%, 78.38%, 78.57%; subject supports 49, 37 and 28 respectively.

Do not select one triplet without naming the training setup, pool the percentages as an overall accuracy, or present them as an architecture-placement effect. This paper supplies useful smart-home behavioral/synthetic-data evidence, not a verified three-deployment latency/cost/state-freshness comparison. The different numbers illustrate why table context must survive extraction.

## Scalable edge-DT short paper: owner copy resolves the domain, not all metadata

**Towards a Scalable Architecture for Building Digital Twins at the Edge**, DOI https://doi.org/10.1145/3583740.3626807. Existing `54ZX9AQJ`. The lead inspected its abstract, architecture/CACC description, prototype and results in indexed full text. The owner copy's first author is Alanezi; Crossref reverses the two authors. Preserve that conflict pending publisher/version confirmation.

The prototype sends four Arduino sensor values (temperature, humidity, loudness and light) over Wi-Fi to a Python CACC, updates Eclipse Ditto, triggers Java/Eureka service lookup and calls an anomaly classifier. Reported elapsed times run from CACC receipt of the update to classification result, including the service chain: RF approximately 2.2 s, SVM approximately 4.1 s, MLP between them. These are **not** command-to-confirmed-physical-action times, and are not a controlled cloud/edge/hybrid comparison. Broader differentiated communication/context adaptation is partly proposed; do not infer comprehensive scalability validation from the title.

## Closest-source rechecks — 2026-11-24

This is a deeper, targeted revisit of existing records, **not another search round or additional sources**. Reading depth remains 40 targeted-full-text / 58 substantive-abstract / one metadata-only across 99 references. The lead re-inspected Picone's indexed owner attachment; an independent delegated reviewer rechecked the public Famakinwa/Stogia primary PDFs. Public full-text access follow-up for the comparison papers did not resolve their methods. These are AI-assisted research checks, not independent human peer review or a double-screened systematic review.

### Picone L033: stronger competing evidence and a moving observer

Source: DOI https://doi.org/10.1145/3573206; existing Zotero `WCQVJF4Q`, indexed attachment `VQZFIAS3`, 32 pages. Re-read §§4.3, 5.1–5.5, 6.1–6.3 and 7, including Table 2 and the text/captions of Figures 8, 11–13. Locators below use article pagination `8:page`; indexed text does not substitute for inspecting an unread figure's graphical data.

- **Real actuation-related experiments do exist.** §4.3 and §5.4/Figure 8, pp. 8:14–15 and 8:18–19, integrate Philips Hue and IKEA Trådfri lights through their bridges and compare sensing/actuation response with and without EDTs. Do not say the entire paper uses only emulation or never tests actuation. The inspected method does not establish an independent optical-action threshold or independently acquired physical-state error; this is narrower than saying no physical hardware was used.
- **Its generic delay label is not our physical endpoint.** Table 2, p. 8:15, defines E2E delay as EDT processing of incoming/outgoing messages. Startup, CPU and heap are separate metrics. §5.1 averages startup phases over 1,000 distinct runs; §5.2 uses 10,000 messages for the QoS comparison. Those counts must not be transferred to §6.2 as its independent replication count. A common number of repetitions for every experiment was not established by this revisit.
- **Local framework contrast:** §6.1/Figure 11, pp. 8:20–22, puts both EDT and Ditto on the edge, with emulated CoAP/MQTT devices over Wi-Fi and Ditto SDK integration. Reported differences therefore include framework, adapter and protocol effects. It is not a Ditto-cloud versus EDT-edge placement-only experiment.
- **Moving consumer and changed integration:** §6.2/Figure 12, pp. 8:22–25, explicitly deploys the Azure consumer in the cloud and the EDT consumer at the edge. Devices are emulated on the edge, with 10 messages/s and 200-byte payloads. MQTT topic structure, security configuration and payload format are adapted between paths. The local path uses Wi-Fi; Azure uses a European datacenter over Gigabit fibre. The reported cloud mean 153 ms/SD 65 ms and edge mean 5 ms/reported variation 0.7 ms describe those configurations. They do not isolate the effect for an identical in-home user, nor establish independent optical actuation latency. The proposed fixed household observer addresses a concrete comparability issue, not just a missing architecture label.
- **Genuine integrated home precedent:** §6.3/Figure 13, pp. 8:25–26, has three emulated temperature/humidity/energy devices, per-device local EDTs, a composed room EDT and synchronized Azure replicas. It evaluates adapter creation/shadowing/integration phases and confirms earlier delay behaviour. Do not recast this integrated experiment as three physical-actuator trials.
- **Scope acknowledged by authors:** §7, pp. 8:27–28, calls the integration an initial, limited comparison and discusses further unreliable-link/networking analysis. CPU/heap/resource overhead is useful evidence, but an attributable household lifecycle monetary calculation and jointly independent physical-error/freshness measurements were not established in the inspected evaluation.

**Resulting correction:** smart-light actuation, edge/cloud comparison and hybrid-like home integration are all prior art. The thesis can offer a matched implementation and auditable endpoint/cost/uncertainty extension; it cannot claim to invent any of those ingredients. This materially strengthens the replication/extension framing.

### Famakinwa L097: version resolved at retrieval, not permanently

DOI https://doi.org/10.21203/rs.3.rs-10715002/v1; Zotero `TKVA5GWI`. Public primary sources: [v1 PDF](https://www.researchsquare.com/article/rs-10715002/v1.pdf) and [latest PDF](https://www.researchsquare.com/article/rs-10715002/latest.pdf). On 2026-11-24 the delegated reviewer downloaded both: 29 pages, byte-identical SHA-256 `aaade0119a68786cf971f8003396b24cf53d400033dfefd3e2ce364f7aa6aa0b`. Cover identifies v1, posted 15 September 2026. This resolves the earlier `latest.pdf` ambiguity **for those retrieved resources only**; use the versioned link when citing and do not assume the latest URL is immutable. It remains a preprint, not established peer-reviewed journal evidence.

Primary recheck: §2.2/Table 4, printed pp. 8–9/PDF pp. 9–10; §2.4.1 Equation 1, printed p. 11/PDF p. 12; Table 6, printed p. 16/PDF p. 17; §3.5, printed pp. 20–21/PDF pp. 21–22; exclusions/scope in §§2.4 and 4.3. The cover shifts PDF pagination by one.

- One residential testbed, three Milesight AM319 nodes, a predefined 21-day analysed window; device sampling 10 s, transmission 600 s, DT polling 60 s. LoRaWAN → gateway → cloud database → REST → Unity. After deduplication, 10,021 unique records; after screening, 9,997 environmental measurements. These are not independent homes or independently randomized architecture trials.
- Equation 1 is first polling retrieval of a reading minus its device timestamp. Uniqueness uses device ID plus timestamp; repeated keys do not update the virtual state and are excluded from first-arrival latency. It does not separately instrument physical acquisition, cloud persistence, rendered-frame completion or physical actuation.
- Table 6: node medians 31/33/33 s, p95 60/61/61 s; overall median 33 s and p95 61 s. §3.5 separately gives approximately 300 s median age across retrieved records and approximately 88.5% repeated retrievals. Filtering changes the analysis population, not the underlying system's speed. **Do not claim a demonstrated 300-to-33-second latency improvement.**
- Clock/exclusion limitations remain material: 22 negative timestamp-misalignment records and two extreme positive records were removed. Preserve that warning rather than copying the cleaned distribution as clock-grounded truth. First retrieval, retrieved-record age and continuous held-view AoI are different estimands. Do not infer confidence intervals or independent physical-state accuracy from the observation count.
- Closed-loop/bidirectional operational control is outside its stated scope, and the evaluated architecture is cloud-only. It is direct residential temporal-fidelity prior art, not the proposed matched three-placement physical-control/TCO experiment.

**Design consequence:** source keys, separate timestamps/endpoints, duplicate accounting, time-weighted age and explicit clock-invalid diagnostics are necessary. Freshness itself is not novel.

### Stogia L098: monetary household precedent, not audited lifecycle cost

DOI https://doi.org/10.3390/app142411834; Zotero `67JF6X46`; [publisher primary PDF](https://mdpi-res.com/d_attachment/applsci/applsci-14-11834/article_deploy/applsci-14-11834.pdf), 28 pages. Independent targeted recheck of §5.4/Tables 4–5, pp. 23–25, and §5.5. Printed/PDF pagination coincides. No comparison of earlier manuscript versions was established.

The reported framework-versus-custom estimates include roughly EUR 180 versus EUR 300 household hardware, small standard setup/model costs versus larger custom setup/modelling costs, and a 50-household deployment-time/memory scenario (approximately 13.5 h/<500 MB versus 225–275 h/~25 GB). These support a household affordability/scaling discussion. They do not establish a 50-home randomized deployment trial. Author scenario totals/aggregation have arithmetic/granularity limitations; preserve them as author estimates, not independently audited household expenditure.

Tables 4–5 do not provide a numeric synchronization-latency comparison. A 15-minute setup figure is not per-message latency. A recurring cloud tariff, local-energy/maintenance horizon and complete lifetime ICT boundary were not established by the inspected assessment; §5.5 calls for broader residential validation. This is not evidence that household cost has never been considered. It motivates an explicit, auditable horizon/attribution/recurring-cost extension rather than importing the reported savings percentage.

### Access-limited close competitors remain a novelty risk

- **UniTwin L080**, https://doi.org/10.1109/ACCESS.2025.3619153, Zotero `IPHFGZXC`: substantive abstract already names feedback, synchronization/event response and resource-utilization cost across UniTwin/Azure/WLDT/Ditto. A lead access recheck on 2026-11-24 reached the DOI-resolved IEEE document `11196751` but returned an empty 202 HTML response; correct-document stamp/getPDF and Crossref-linked staging PDF routes returned HTTP 418 rather than a readable primary paper. Metadata lookup and failed download attempts do **not** upgrade reading depth. Exact physical endpoint, currency denomination, component matching, independent reference and household horizon remain **unknown, not absent**.
- **Bellavista L032**, https://doi.org/10.1016/j.future.2024.03.052, Zotero `M4FXFDTG`: independent reviewers inspected the substantive abstract and attempted public publisher/institutional routes. The abstract describes two serverless implementations (cloud-provider and on-premises edge) plus a microservices implementation and experimentally evaluated cyber–physical entanglement, with hundreds-versus-tens of milliseconds. That is already competing implementation/evaluation evidence. Public publisher/institutional access challenges and metadata-only API responses did not expose primary methods. Exact endpoints, physical reference, repetitions, cost denomination and matching remain unknown. Do not equate its three implementation approaches with three matched placements or rule them out as irrelevant.

No authentication/CAPTCHA bypass was used. Lawful university/library/author access remains a human follow-up before final novelty assertions. The unresolved studies could strengthen or overturn the working gap; neither should be excluded to preserve it. The existing 2026-11-21 citation ledger is unchanged and is not a log of these 2026-11-24 reading/access rechecks.

### Additional details from the complete independent reports

The complete source/feasibility reports arrived after the first follow-up was published. The following preserves material details that were not visible in the initially bounded report summaries; it does not change the corpus size, reading-depth categories or the access-limited gap decision.

**Famakinwa — reliability denominator and statistical caveats.** §2.4.2, printed pp. 11–12/PDF pp. 12–13, and Table 5, printed p. 14/PDF p. 15, define reliability as distinct scheduled reporting windows with at least one reading divided by expected windows: **7,645 / 9,072 = approximately 84.3%**, not 9,997 individual readings divided by expected messages. Of the 9,997 analysed readings, 8,063 are classified within scheduled windows and 1,934 off-schedule; multiple readings may occupy one window. Reported short update intervals and extra uplinks have an unresolved cause (§4.3). Window origin, boundary tolerance and off-schedule assignment would need a more executable rule for replication. Do not equate this window-reliability metric with sequence-based packet delivery.

§2.4.3, printed p. 12/PDF p. 13, removes 22 negative latency observations and two above 1,200 s. Its `L > 63 s` delayed threshold comprises 60 s polling plus an **assumed** 3 s processing allowance; it is not the deduplication rule. §4.3 explicitly calls for clock-synchronization/timestamp verification; removing negatives does not prove that remaining positives are unbiased. Excluding genuine extreme positive delays can also change the tail: preserve an all-observation sensitivity, not just cleaned results. The one-sided SNR comparison (§3.5: n = 9,648 versus 334, medians 6.5/6.2 dB, p = 0.249) totals 9,982 because 15 observations lack radio metadata. Nonsignificance is not proof that radio quality has no effect or that polling causally explains the remainder. **Locator refinement:** exclusion of closed-loop actuation, prediction and bidirectional operational control is in §2.3 immediately before §2.4, printed p. 11/PDF p. 12. The architecture trade-off illustration is conceptual, not an evaluated edge/hybrid arm.

**Stogia — implemented interaction is stronger than upfront-cost evidence alone.** The delegated primary recheck also inspected §3.1, p. 6; §5.1/Table 3, p. 16; and §5.2–5.3, pp. 17–22. The paper describes a residential-project simulation/case study, an apartment layout, Raspberry Pi 5/ICON/Z-Wave components and Unreal Engine integration. §5.3.2 explicitly describes **user-triggered thermostat/ventilation changes sent back to physical devices**. This is existing bidirectional home-DT interaction, though not an independently confirmed action-latency experiment. Do not imply the paper is merely a passive dashboard or that the 50-user scaling scenario is a physical cohort.

Its Tables 4–5 report satisfaction values, but the inspected evaluation does not establish a participant count, recruitment/instrument, raw distribution or uncertainty for those comparisons; §5.5 says usability relied primarily on predefined use cases. The shared-model versus 50-custom-model memory total is an **asset-size/scaling scenario**, not matched runtime RAM under 50 concurrent household streams. Per-home state, time-series storage, clients and server resources need their own accounting.

**Stogia — transparent arithmetic, not silently repaired source data.** Table 5, p. 24, gives EUR 180 hardware/household, negligible setup and EUR 1–2 for one shared model, versus EUR 300 hardware + EUR 20–30 setup + EUR 40–50 per custom model. A literal 50-household sum is EUR **9,001–9,002 before unspecified setup**, versus EUR **18,000–19,000**. The prose, p. 25, instead reports approximately EUR 9,050 versus EUR 15,000–20,000; its rounded 40–55% reduction corresponds to those prose totals. These are arithmetic reconciliations of author estimates, **not new measured costs**. Do not silently replace the paper's totals with one interpretation. No priced device-level reconciliation to Table 3, recurring ICT cost horizon, labour-rate basis, maintenance/licensing or tax treatment is established by that estimate.

**UniTwin — repository inspection is not a benchmark-methods reading.** The delegated reviewer additionally read the public [author repository README](https://github.com/T-Haeussermann/UniTwinFramework) at tree `69aa030c214535758ad85be3654a0668555f1249` and inspected the filename listing for paper/benchmark/evaluation/PDF material. The inspected tree did not provide a manuscript or resolve the published experimental controls; this was not a benchmark-code audit. The abstract explicitly describes a dedicated sensor/actuator device and dynamic control/feedback, plus intelligence localization, control integration and resource-utilization cost. These challenge first-feedback/localization/cost claims, but do not establish independently observed physical completion, money units or matched deployments. The item's then-current sole child was a prior review note, not a PDF. Bellavista public institutional/publisher attempts likewise yielded challenges or metadata-only responses, not methods. No additional numerical benchmark result or full-text reading is claimed for either source.

**Feasibility recommendation and dissent.** The independent feasibility reviewer proposed an **18-run, approximately two-minute-trace** allocation (three placements × baseline/outage × three blocks), while the lead's initial sketch expanded to 27 five-minute runs by adding a delayed-WAN level. A methods reviewer challenged that sketch as not tiny: 162 minutes including warm-up, before resets, checks and analysis, and up to 1,620 attempted commands. The revised grounding prefers one six-run baseline/outage block first, with at most two additional blocks if measurement/equivalence gates pass; delayed-WAN scaling is deferred. This is a reasoned reduction in a proposed future assessment, not a completed experiment or power analysis. A real supervisory target change must occur across the outage so the hybrid's remote dependency is actually exercised. Binary state, source-age and deadline/completion validity take priority over optional lux MAE or physical-fault injection.

### Additional owner-requested source audit

Three further adversarial reviews inspected committed artifacts at `199ecc39a34939ece53bbccd2c7501258b81ce69`; this source pass also returned to selected public primary passages. No source was added and no reading-depth category was upgraded. These are precision/coverage corrections, not evidence of exhaustive search or a first-ever contribution.

**Knebel L026:** [arXiv v3](https://arxiv.org/pdf/2012.06118v3), 7 May 2021, manuscript header 6 May, §§5.2–6, pp. 5–7. Preserve initial December 2020 submission metadata separately from the inspected version. Three KVM VMs share one physical server. Cloud is provisioned at **2 vCPUs/4 GB**, fog/client at **1 vCPU/1 GB** each. Scenario 1 imposes **100±10 ms at client**; scenarios 2–3 impose **40±10 ms at client and 20±5 ms at fog**. The quoted means are therefore conditional on different resource/network profiles, not measured geographic-WAN superiority or placement alone under matched resources.

§5.2, p. 5, describes **1/3/5 sources**, **100/1,000/10,000/100,000 messages per source**, **10–2,560 ms** publication intervals and **8–512 byte** payloads. Figures 2–4/Table 1, pp. 6–7, include the familiar 1,000-message/64-byte/80-ms case; that is **one illustrated configuration**, not the study's entire workload. Workload/rate/payload variation is stronger existing prior art than the shorthand suggested. Message counts still do not establish independent-run replication; no final journal relationship was verified.

**Famakinwa L097:** versioned v1 §2.3, printed p. 10/PDF p. 11, describes stale/unavailable measurements switching their virtual elements to a warning state rather than displaying outdated information. Visible stale-state handling is therefore also prior art. The inspected passage does not supply an executable warning threshold or its validation. Unseen-key acceptance in §2.2 is not itself proof of chronological advancement: uniqueness, out-of-order handling, source age and warning/display semantics need distinct rules. Our proposed held-view age accounting is a declared observer convention, not a description of that paper's UI. No additional numeric result or upgrade of inaccessible UniTwin/Bellavista methods follows from this pass.

**Complete additional-audit provenance:** the source reviewer also rechecked Stogia's publisher PDF §4.1 and §§5.1–5.5 (pp. 12, 16–26), without a version comparison or graphical-data audit; no additional material defect was found there. Famakinwa v1's retrieved hash matched the recorded hash; this reviewer did not independently retrieve `latest.pdf`. Picone public routes were access-challenged in this additional pass, so its committed claims were audited but **not independently corroborated against primary text by this reviewer**. UniTwin/Bellavista primary methods also remained unread. Earlier owner-library Picone readings are separate evidence, not a successful fresh public retrieval. This pass did not audit benchmark code, reproduce raw data, re-extract all 99 papers or establish citation saturation.
