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
