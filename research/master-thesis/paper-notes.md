# Paper-by-paper screening notes

Accessed 2026-11-20 UTC. Paraphrased extraction, not full-paper reproduction. Targeted full-text means relevant sections inspected by the lead or a research worker; it does not mean every page/proof was read. Abstract means substantive abstract only. Priority1 is immediate reading,2 supporting,3 context. Bibliographic versions and unresolved conflicts are explicit.

## L001 — EdgeBench: Benchmarking Edge Computing Platforms

Anirban Das; Stacy Patterson; Mike Wittie (2018). 2018 IEEE/ACM International Conference on Utility and Cloud Computing Companion (UCC Companion). https://doi.org/10.1109/UCC-Companion.2018.00053

- Cluster: benchmark; relevance: RQ1,RQ2-inputs,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Edge/cloud implementations of audio,image,scalar workloads; compute/network/storage delay and resources; rough cloud estimate not household TCO.
- Evidence access: https://arxiv.org/pdf/1811.05948
- Zotero: `VU3WR3MW` (new).

## L002 — DeFog: Fog Computing Benchmarks

Jonathan McChesney; Nan Wang; Ashish Tanwer; Eyal de Lara; Blesson Varghese (2019). Proceedings of the 4th ACM/IEEE Symposium on Edge Computing. https://doi.org/10.1145/3318216.3363299

- Cluster: benchmark; relevance: RQ1,RQ2-inputs,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Explicit edge/cloud/hybrid; six applications;25 repetitions;CPU/network stress;weak edge compute can offset network advantage;not DT.
- Evidence access: https://arxiv.org/pdf/1907.10890
- Zotero: `HQFGSD7Z` (new).
- Bibliographic caution: Crossref short title DeFog; expanded title verified from read manuscript.

## L003 — The hidden cost of the edge

Ahmed Ali-Eldin; Bin Wang; Prashant Shenoy (2021). Proceedings of the International Conference for High Performance Computing, Networking, Storage and Analysis. https://doi.org/10.1145/3458817.3476142

- Cluster: benchmark; relevance: RQ1,RQ2-inputs,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Edge performance inversion:queueing can outweigh network advantage;selected15page preprint intro/results/trace experiment/conclusion inspected;not DT and hidden cost means latency,not monetary TCO.
- Evidence access: https://arxiv.org/pdf/2104.14050
- Zotero: `RFZI3I4S` (new).

## L004 — A digital twin framework for improving energy efficiency and occupant comfort in public and commercial buildings

Anders Clausen; Krzysztof Arendt; Aslak Johansen; Fisayo Caleb Sangogboye; Mikkel Baun Kjærgaard; Christian T. Veje; Bo Nørregaard Jørgensen (2021). Energy Informatics. https://doi.org/10.1186/s42162-021-00153-9

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; adjacent building DT.
- Extraction: Live139m2 classroom;MPC versus rules on different one-day dates;damper energy proxy;authors cannot quantify energy savings or decisively outperform temperature control.
- Evidence access: https://findresearcher.sdu.dk/ws/files/192525908/A_digital.pdf
- Zotero: `TNQX3NMB` (new).

## L005 — From Building Information Model to Digital Twin: A Framework for Building Thermal Comfort Monitoring, Visualizing, and Assessment

Giuseppe Desogus; Caterina Frau; Emanuela Quaquero; Giulia Rubiu (2023). Buildings. https://doi.org/10.3390/buildings13081971

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; adjacent building DT.
- Extraction: Municipal offices,BIM/sensors/Dynamo monitoring;claimed scalable/modular framework not numeric benchmark;fulltexts blocked.
- Evidence access: https://doi.org/10.3390/buildings13081971
- Zotero: `KF3ARHCA` (new).

## L006 — Improving building occupant comfort through a digital twin approach: A Bayesian network model and predictive maintenance method

Haidar Hosamo Hosamo; Henrik Kofoed Nielsen; Dimitrios Kraniotis; Paul Ragnar Svennevig; Kjeld Svidt (2023). Energy and Buildings. https://doi.org/10.1016/j.enbuild.2023.112992

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; adjacent building DT.
- Extraction: Two non-residential Norwegian buildings;BIM/live sensors/occupant feedback/Bayesian comfort and predictive maintenance;classification speed/accuracy not deployment freshness.
- Evidence access: https://www.sciencedirect.com/science/article/pii/S0378778823002220
- Zotero: `XWDSLYA5` (existing).

## L007 — Co-zyBench: Using Co-Simulation and Digital Twins to Benchmark Thermal Comfort Provision in Smart Buildings

Jun Ma; Dimitrije Panic; Roberto Yus; Georgios Bouloukakis (2024). 2024 IEEE International Conference on Pervasive Computing and Communications (PerCom). https://doi.org/10.1109/percom59722.2024.10494430

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; adjacent building DT.
- Extraction: EnergyPlus/occupant DT co-simulation;18occupants/5climates/132simulated workdays/5repeats/30min feedback;comfort/equality/kWh,not placement or wall-clock freshness.
- Evidence access: https://inria.hal.science/hal-04514006/document
- Zotero: `QK3NSJS9` (new).

## L008 — Modeling indoor thermal comfort in buildings using digital twin and machine learning

Ziad ElArwady; Ahmed Kandil; Mohanad Afiffy; Mohamed Marzouk (2024). Developments in the Built Environment. https://doi.org/10.1016/j.dibe.2024.100480

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; adjacent building DT.
- Extraction: Real-building WiFi/BIM plus Prophet/NeuralProphet;no numerical held-out error verified;prediction is not current-state freshness.
- Evidence access: https://doi.org/10.1016/j.dibe.2024.100480
- Zotero: `KHXHSGDT` (new).

## L009 — Digital Twin-Enabled Building Information Modeling–Internet of Things (BIM-IoT) Framework for Optimizing Indoor Thermal Comfort Using Machine Learning

Fahad Iqbal; Shayan Mirzabeigi (2025). Buildings. https://doi.org/10.3390/buildings15101584

- Cluster: building-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; adjacent building DT.
- Extraction: Office hybridProphet-LSTM test temperature MAE0.29C/R2.96;hybrid model is not hybrid edge/cloud placement;forecast error not replica freshness.
- Evidence access: https://doi.org/10.3390/buildings15101584
- Zotero: `XUHFWZ5M` (new).

## L010 — Digital twin technology for thermal comfort and energy efficiency in buildings: A state-of-the-art and future directions

Victor Adetunji Arowoiya; Robert Christian Moehler; Yihai Fang (2024). Energy and Built Environment. https://doi.org/10.1016/j.enbenv.2023.05.004

- Cluster: building-dt-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Thermal comfort/energy DT state-of-art;scientometric and systematic synthesis,not primary architecture placement experiment;2023online/2024issue.
- Evidence access: https://www.sciencedirect.com/science/article/pii/S2666123323000314
- Zotero: `ZYYC3B9J` (existing).

## L011 — Cloud Computing: Case Studies and Total Cost of Ownership

Yan Han (2011). Information Technology and Libraries. https://doi.org/10.6017/ital.v30i4.1871

- Cluster: cost; relevance: RQ2,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Five-year hardware/support/staff/space/electricity model;historic institutional prices;explicit omissions include bandwidth/security;not home TCO outcome.
- Evidence access: https://ital.corejournals.org/index.php/ital/article/download/1871/1709
- Zotero: `8XR5KU2C` (new).

## L012 — Costing of Cloud Computing Services: A Total Cost of Ownership Approach

Benedikt Martens; Marc Walterbusch; Frank Teuteberg (2012). 2012 45th Hawaii International Conference on System Sciences. https://doi.org/10.1109/HICSS.2012.186

- Cluster: cost; relevance: RQ2,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Formal cloud TCO methodology;organizational/startup framing;not current household pricing;full cost categories need full text.
- Evidence access: https://api.openalex.org/works/https://doi.org/10.1109/HICSS.2012.186
- Zotero: `3RBGM5P4` (new).

## L013 — A Total Cost of Ownership Model for Cloud Computing Infrastructure

Simon Heinrich; Thomas Schuster; Nils Kreft; Raphael Volz (2023). Proceedings of the Annual Hawaii International Conference on System Sciences. https://doi.org/10.24251/hicss.2023.703

- Cluster: cost; relevance: RQ2,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Adoption/procurement/migration/operation/usage/exit lifecycle;not household DT;fulltext challenge blocked.
- Evidence access: https://doi.org/10.24251/hicss.2023.703
- Zotero: `A4VFNBBF` (new).

## L014 — Design Science in Information Systems Research

Alan R. Hevner; Salvatore T. March; Jinsoo Park; Sudha Ram (2004). MIS Quarterly. https://doi.org/10.2307/25148625

- Cluster: dsr; relevance: method; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Artifact-based research contribution and evaluation framework;not a statistical experiment prescription.
- Evidence access: https://doi.org/10.2307/25148625
- Zotero: `CCFMCG4K` (new).
- Bibliographic caution: Removed trailing footnote marker 1 from Crossref title; title corroborated by literature-methods worker.

## L015 — A Design Science Research Methodology for Information Systems Research

Ken Peffers; Tuure Tuunanen; Marcus A. Rothenberger; Samir Chatterjee (2007). Journal of Management Information Systems. https://doi.org/10.2753/MIS0742-1222240302

- Cluster: dsr; relevance: method; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Six steps include problem/objectives/design/demonstration/evaluation/communication;demonstration is not controlled evaluation.
- Evidence access: https://doi.org/10.2753/MIS0742-1222240302
- Zotero: `7P5XAB54` (new).

## L016 — Gemini Principles-Based Digital Twin Maturity Model for Asset Management

Long Chen; Xiang Xie; Qiuchen Lu; Ajith Kumar Parlikad; Michael Pitt; Jian Yang (2021). Sustainability. https://doi.org/10.3390/su13158224

- Cluster: dt-evaluation; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: 3dimensions/9subdimensions/27rubrics;40expert survey;two cases;ordinal maturity is not operational runtime performance.
- Evidence access: https://www.repository.cam.ac.uk/handle/1810/325870
- Zotero: `FSD9MQNC` (new).

## L017 — Architecting Digital Twins

Enxhi Ferko; Alessio Bucaioni; Moris Behnam (2022). IEEE Access. https://doi.org/10.1109/ACCESS.2022.3172964

- Cluster: dt-evaluation; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Mapping1630candidates/140primary studies;layered/SOA prevalence does not imply performance superiority.
- Evidence access: https://doi.org/10.1109/ACCESS.2022.3172964
- Zotero: `XQD8QGWW` (new).

## L018 — Digital Twins: A Maturity Model for Their Classification and Evaluation

Jan-Frederik Uhlenkamp; Jannicke Baalsrud Hauge; Eike Broda; Michael Lutjen; Michael Freitag; Klaus-Dieter Thoben (2022). IEEE Access. https://doi.org/10.1109/ACCESS.2022.3186353

- Cluster: dt-evaluation; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: 7categories/31ranked characteristics/5production-logistics cases;ordinal classification not latency/freshness/cost experiment.
- Evidence access: https://doi.org/10.1109/ACCESS.2022.3186353
- Zotero: `CV3CI3ZJ` (new).

## L019 — A standardized approach for measuring the performance and flexibility of digital twins

Foivos Psarommatis; Gokan May (2023). International Journal of Production Research. https://doi.org/10.1080/00207543.2022.2139005

- Cluster: dt-evaluation; relevance: RQ1,RQ2-inputs,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Four operational dimensions:accuracy,accuracy variance,response time,response-time variance;DTflex separate;proposed method not international standard;model time not automatically action E2E.
- Evidence access: https://doi.org/10.1080/00207543.2022.2139005
- Zotero: `47SWQAS4` (existing).

## L020 — Evaluation framework for domain-specific digital twin platforms

Zhao Tang; Dayuan Zhuang; Jianjun Zhang (2025). Scientific Reports. https://doi.org/10.1038/s41598-024-82154-8

- Cluster: dt-evaluation; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: High-speed-rail platform evaluation using expert-weighted BWM/FCE;14secondary indicators/4primary;not measured edge/cloud/hybrid latency;quantitative scoring is not operational measurement.
- Evidence access: https://www.ebi.ac.uk/europepmc/webservices/rest/PMC11950378/fullTextXML
- Zotero: `IT2PZ93H` (new).

## L021 — Digital Twin in the IoT Context: A Survey on Technical Features, Scenarios, and Architectural Models

Roberto Minerva; Gyu Myoung Lee; Noël Crespi (2020). Proceedings of the IEEE. https://doi.org/10.1109/JPROC.2020.2998530

- Cluster: dt-foundation; relevance: foundation; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: DT foundational properties and architecture;owner25highlights inspected;conceptual not matched experiment.
- Evidence access: https://ieeexplore.ieee.org/document/9120192
- Zotero: `3BR3YZU4` (existing).

## L022 — AoI-Aware User Service Satisfaction Enhancement in Digital Twin-Empowered Edge Computing

Jing Li; Song Guo; Weifa Liang; Jianping Wang; Quan Chen; Zichuan Xu; Wenzheng Xu (2024). IEEE/ACM Transactions on Networking. https://doi.org/10.1109/tnet.2023.3324704

- Cluster: dt-freshness; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Simulated MEC placement and AoI utility;10.7percent reported algorithm-performance gain is not latency reduction;no household cash.
- Evidence access: https://repository.hkust.edu.hk/ir/Record/1783.1-132345
- Zotero: `PWSA3RD3` (new).

## L023 — AoI-Aware, Digital Twin-Empowered IoT Query Services in Mobile Edge Computing

Jing Li; Song Guo; Weifa Liang; Jie Wu; Quan Chen; Zichuan Xu; Wenzheng Xu; Jianping Wang (2024). IEEE/ACM Transactions on Networking. https://doi.org/10.1109/tnet.2024.3395709

- Cluster: dt-freshness; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Simulated query freshness/delay;approximation allows bounded capacity violations,heuristic avoids them;objective wording needs equation check.
- Evidence access: https://repository.hkust.edu.hk/ir/Record/1783.1-138758
- Zotero: `NRCP57HN` (new).

## L024 — From Age of Information to Age of Digital Twin: A Review on Synchronization Metrics for IoT Networks

Ali Loubany; May Itani; Sanaa Sharafeddine (2025). IEEE Access. https://doi.org/10.1109/ACCESS.2025.3591589

- Cluster: dt-freshness; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: 2025 synchronization-metric review introduces Age of Digital Twin and network-scenario formulations;abstract inspected,formula not extracted;not a standardized or experimentally validated household metric.
- Evidence access: https://api.openalex.org/works/https://doi.org/10.1109/ACCESS.2025.3591589
- Zotero: `RZRVXG2C` (new).

## L025 — A Smart Manufacturing Service System Based on Edge Computing, Fog Computing, and Cloud Computing

Qinglin Qi; Fei Tao (2019). IEEE Access. https://doi.org/10.1109/ACCESS.2019.2923610

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Hierarchical smart-manufacturing edge/fog/cloud architecture;expected DT shop-floor application,not abstract evidence of matched physical comparison.
- Evidence access: https://ieeexplore.ieee.org/document/8740963
- Zotero: `7D6PGE4N` (existing).

## L026 — A Cloud-Fog Computing Architecture for Real-Time Digital Twins

Francisco Paiva Knebel; Juliano Araujo Wickboldt; Edison Pignaton de Freitas (2020). arXiv. https://doi.org/10.48550/arXiv.2012.06118

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: VM/emulated network cloud/fog+cloud/fog-only mean messaging182.45/84.43/66.08ms;not physical actuation;preprint,check later version.
- Evidence access: https://arxiv.org/pdf/2012.06118
- Zotero: `D3RN5D49` (new).
- Bibliographic caution: Initial submission date; later revision exists. Preprint/version relationship needs publication check before final thesis citation.

## L027 — Optimal Placement of Social Digital Twins in Edge IoT Networks

Olga Chukhno; Nadezhda Chukhno; Giuseppe Araniti; Claudia Campolo; Antonio Iera; Antonella Molinaro (2020). Sensors. https://doi.org/10.3390/s20216181

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Numerical CPLEX150static devices/9edges;distance-derived delay,radio/intra-edge delay omitted;no cloud baseline or home TCO.
- Evidence access: https://www.ebi.ac.uk/europepmc/webservices/rest/PMC7662998/fullTextXML
- Zotero: `GJ3R5957` (new).

## L028 — Placement of Social Digital Twins at the Edge for Beyond 5G IoT Networks

Olga Chukhno; Nadezhda Chukhno; Giuseppe Araniti; Claudia Campolo; Antonio Iera; Antonella Molinaro (2022). IEEE Internet of Things Journal. https://doi.org/10.1109/JIOT.2022.3190737

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: 14page author postprint;computation delay excluded/static social relations;migration simulated not runtime migration implementation.
- Evidence access: https://zenodo.org/records/6855405
- Zotero: `NGA9P25J` (new).

## L029 — Efficient Task Offloading Algorithm for Digital Twin in Edge/Cloud Computing Environment

Ziru Zhang; Xuling Zhang; Guangzhi Zhu; Yuyang Wang; Pan Hui (2023). arXiv. https://doi.org/10.48550/arXiv.2307.05888

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: MEC/MCC simulation delay+energy objective;decision runtime below0.01s not E2E latency;preprint,not household cash or ground-truth state error.
- Evidence access: https://arxiv.org/pdf/2307.05888
- Zotero: `HP5HKSXS` (new).
- Bibliographic caution: Initial submission date; later revision exists. Preprint/version relationship needs publication check before final thesis citation.

## L030 — Towards a Scalable Architecture for Building Digital Twins at the Edge

Shivakant Mishra; Khaled Alanezi (2023). Proceedings of the Eighth ACM/IEEE Symposium on Edge Computing. https://doi.org/10.1145/3583740.3626807

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Existing Zotero54ZX9AQJ short paper architecture/experiments inspected directly:Arduino4sensors→CACC→Ditto→Eureka→anomaly classifier;RF2.2s/SVM4.1s measured in-edge pipeline,not physical action or network-inclusive E2E;context adaptation/scaling partly proposed,not fully evaluated;general IoT not building-domain.
- Evidence access: https://doi.org/10.1145/3583740.3626807
- Zotero: `54ZX9AQJ` (existing).
- Bibliographic caution: Crossref author order Mishra/Alanezi conflicts with indexed owner PDF Alanezi/Mishra;2023 event/2024 online discrepancy. Preserve existing record,resolve against publisher before final citation.

## L031 — Digital Twins & Fluid Computing in the Edge-to-Cloud Compute Continuum

Marco Picone; Luca Bedogni; Marcello Pietri; Marco Mamei; Franco Zambonelli (2024). 2024 IEEE International Conference on Pervasive Computing and Communications Workshops and other Affiliated Events (PerCom Workshops). https://doi.org/10.1109/PerComWorkshops59983.2024.10503446

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Continuum/fluid placement concept;no quantitative home benchmark verified from abstract.
- Evidence access: https://doi.org/10.1109/PerComWorkshops59983.2024.10503446
- Zotero: `QBISEVMT` (new).

## L032 — Exploiting microservices and serverless for Digital Twins in the cloud-to-edge continuum

Paolo Bellavista; Nicola Bicocchi; Mattia Fogli; Carlo Giannelli; Marco Mamei; Marco Picone (2024). Future Generation Computer Systems. https://doi.org/10.1016/j.future.2024.03.052

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Three implementation approaches;hundreds-versus-tens-ms entanglement reported in abstract;runtime/platform effects not pure placement;full text needed.
- Evidence access: https://doi.org/10.1016/j.future.2024.03.052
- Zotero: `M4FXFDTG` (new).

## L033 — A Flexible and Modular Architecture for Edge Digital Twin: Implementation and Evaluation

Marco Picone; Marco Mamei; Franco Zambonelli (Febr). ACM Transactions on Internet of Things. https://doi.org/10.1145/3573206

- Cluster: dt-placement; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; very close direct home/edge-cloud DT prior.
- Extraction: Closest seed:EDT modular implementation;local Ditto baseline;Azure observability comparison153ms versus5ms under reported setup;integrated smart-home room3emulated sensors/local-cloud replicas;not independent physical-actuation latency or household TCO.
- Evidence access: https://dl.acm.org/doi/10.1145/3573206
- Zotero: `WCQVJF4Q` (existing).

## L034 — Edge Centric Secure Data Sharing with Digital Twins in Smart Ecosystems

Glen Cathey; James Benson; Maanak Gupta; Ravi Sandhu (2021). 2021 Third IEEE International Conference on Trust, Privacy and Security in Intelligent Systems and Applications (TPS-ISA). https://doi.org/10.1109/TPSISA52974.2021.00008

- Cluster: dt-security; relevance: foundation; priority: 3-context.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Pi4 security tag-processing overhead500trials;network/device interactions excluded;not E2E actuation or measured privacy-risk reduction.
- Evidence access: https://arxiv.org/pdf/2110.04691
- Zotero: `A3798BZE` (new).

## L035 — A Survey on Digital Twin for Industrial Internet of Things: Applications, Technologies and Tools

Hansong Xu; Jun Wu; Qianqian Pan; Xinping Guan; Mohsen Guizani (2023). IEEE Communications Surveys & Tutorials. https://doi.org/10.1109/COMST.2023.3297395

- Cluster: dt-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Industrial DT survey;actual authors Xu et al.,not Khan;applications/tools and enabling technologies,not household comparative outcome.
- Evidence access: https://ieeexplore.ieee.org/document/10188847
- Zotero: `4JAFUAJF` (existing).

## L036 — A Survey on Digital Twins: Architecture, Enabling Technologies, Security and Privacy, and Future Prospects

Yuntao Wang; Zhou Su; Shaolong Guo; Minghui Dai; Tom H. Luan; Yiliang Liu (2023). IEEE Internet of Things Journal. https://doi.org/10.1109/JIOT.2023.3263909

- Cluster: dt-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: IoDT architecture/enabling technologies/security;IEEE IoT Journal is venue;not a primary home-placement experiment.
- Evidence access: http://arxiv.org/abs/2301.13350
- Zotero: `PZ9ZVSYU` (existing).

## L037 — A comprehensive survey of digital twins: Applications, technologies and security challenges

Sekione Reward Jeremiah; Abir El Azzaoui; Neal N. Xiong; Jong Hyuk Park (2024). Journal of Systems Architecture. https://doi.org/10.1016/j.sysarc.2024.103120

- Cluster: dt-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Applications/architectural layers/security framework;Journal of Systems Architecture,not ScienceDirect as venue.
- Evidence access: https://www.sciencedirect.com/science/article/pii/S1383762124000572
- Zotero: `A94WFCUZ` (existing).

## L038 — A comprehensive survey of Network Digital Twin architecture, capabilities, challenges, and requirements for Edge–Cloud Continuum

Syed Mohsan Raza; Roberto Minerva; Noel Crespi; Maira Alvi; Manoj Herath; Hrishikesh Dutta (2025). Computer Communications. https://doi.org/10.1016/j.comcom.2025.108144

- Cluster: dt-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Network DT edge-cloud continuum/stakeholders/modeling;survey,not measured household deployment tradeoffs.
- Evidence access: https://www.sciencedirect.com/science/article/pii/S014036642500101X
- Zotero: `EP7SN5KE` (existing).

## L039 — Edge Computing: Vision and Challenges

Weisong Shi; Jie Cao; Quan Zhang; Youhuizi Li; Lanyu Xu (2016). IEEE Internet of Things Journal. https://doi.org/10.1109/JIOT.2016.2579198

- Cluster: edge-foundation; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Edge definition/case studies/vision/challenges incl smart home;conceptual not matched deployment measurement.
- Evidence access: https://ieeexplore.ieee.org/document/7488250
- Zotero: `7NUBKTSX` (existing).

## L040 — Comparison of edge computing implementations: Fog computing, cloudlet and mobile edge computing

Koustabh Dolui; Soumya Kanti Datta (2017). . https://doi.org/10.1109/GIOTS.2017.8016213

- Cluster: edge-foundation; relevance: foundation; priority: 3-context.
- Evidence: **metadata-only**; supporting/adjacent.
- Extraction: Existing edge/fog/cloudlet/MEC comparison reference retained as background;abstract/fulltext not verified in this pass;do not use as primary evidence.
- Evidence access: https://doi.org/10.1109/GIOTS.2017.8016213
- Zotero: `IFU8KQKV` (existing).

## L041 — Mobile Edge Computing: A Survey on Architecture and Computation Offloading

Pavel Mach; Zdenek Becvar (2017). IEEE Communications Surveys & Tutorials. https://doi.org/10.1109/COMST.2017.2682318

- Cluster: edge-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: MEC architecture/offloading/resource/mobility survey;mobile-network domain adjacent to household gateway placement.
- Evidence access: https://ieeexplore.ieee.org/document/7879258
- Zotero: `C3ZNHZJI` (existing).

## L042 — A Survey on the Edge Computing for the Internet of Things

Wei Yu; Fan Liang; Xiaofei He; William Grant Hatcher; Chao Lu; Jie Lin; Xinyu Yang (2018). IEEE Access. https://doi.org/10.1109/ACCESS.2017.2778504

- Cluster: edge-survey; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Edge IoT architectures/performance/security taxonomy;survey benefits conditional,not home-DT experiment.
- Evidence access: https://ieeexplore.ieee.org/document/8123913/
- Zotero: `FSKUWFCI` (existing).

## L043 — Rigorous benchmarking in reasonable time

Tomas Kalibera; Richard Jones (2013). Proceedings of the 2013 international symposium on memory management. https://doi.org/10.1145/2464157.2464160

- Cluster: experiment-method; relevance: method; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Hierarchical variation and effect-size confidence intervals;pilot repetition allocation;messages within one run are not independent replications.
- Evidence access: https://kar.kent.ac.uk/33611/45/p63-kaliber.pdf
- Zotero: `4M6SNBZP` (new).

## L044 — Methodological Principles for Reproducible Performance Evaluation in Cloud Computing

Alessandro Vittorio Papadopoulos; Laurens Versluis; Andre Bauer; Nikolas Herbst; Joakim von Kistowski; Ahmed Ali-Eldin; Cristina L. Abad; Jose Nelson Amaral; Petr Tuma; Alexandru Iosup (2021). IEEE Transactions on Software Engineering. https://doi.org/10.1109/TSE.2019.2927908

- Cluster: experiment-method; relevance: method; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Eight principles and reporting review;names/details not extracted from abstract;online2019 versus issue2021.
- Evidence access: https://doi.org/10.1109/TSE.2019.2927908
- Zotero: `3NU4T37V` (new).

## L045 — Real-time status: How often should one update?

Sanjit Kaul; Roy Yates; Marco Gruteser (2012). 2012 Proceedings IEEE INFOCOM. https://doi.org/10.1109/INFCOM.2012.6195689

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Optimal freshness update rate differs from throughput/delay optimization under queue assumptions;not DT deployment evidence.
- Evidence access: https://api.openalex.org/works/https://doi.org/10.1109/INFCOM.2012.6195689
- Zotero: `7RPBS2WJ` (new).

## L046 — Performance Characterization Using AoI in a Single-loop Networked Control System

Jaya Prakash Champati; Mohammad H. Mamduhi; Karl H. Johansson; James Gross (2019). IEEE INFOCOM 2019 - IEEE Conference on Computer Communications Workshops (INFOCOM WKSHPS). https://doi.org/10.1109/INFCOMW.2019.8845114

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Theorem1/corollary1 show estimation error nonlinear function of age;mean-age equivalence special LTI dynamics;not arbitrary home controller.
- Evidence access: https://arxiv.org/abs/1901.06694
- Zotero: `4R595XG9` (new).

## L047 — Sampling of the Wiener Process for Remote Estimation Over a Channel With Random Delay

Yin Sun; Yury Polyanskiy; Elif Uysal (2020). IEEE Transactions on Information Theory. https://doi.org/10.1109/TIT.2019.2937336

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: MSE/AoI equivalence only signal-independent sampling;state-aware threshold can improve MSE;zero-wait not universally optimal.
- Evidence access: https://arxiv.org/abs/1707.02531
- Zotero: `D57RTVIZ` (new).

## L048 — The Age of Incorrect Information: A New Performance Metric for Status Updates

Ali Maatouk; Saad Kriouile; Mohamad Assaad; Anthony Ephremides (2020). IEEE/ACM Transactions on Networking. https://doi.org/10.1109/TNET.2020.3005549

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: SectionII eq3–8:time-since-correct times state penalty;not packet age;always-update result conditional on adopted channel/source/power model.
- Evidence access: https://arxiv.org/abs/1907.06604
- Zotero: `46E54C6Z` (new).

## L049 — Age of Information: An Introduction and Survey

Roy D. Yates; Yin Sun; D. Richard Brown; Sanjit K. Kaul; Eytan Modiano; Sennur Ulukus (2021). IEEE Journal on Selected Areas in Communications. https://doi.org/10.1109/JSAC.2021.3065072

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Source-generation age definition and overview;selected intro/definition inspected,not all proofs.
- Evidence access: https://arxiv.org/abs/2007.08564
- Zotero: `IFIRX2CU` (new).

## L050 — Sampling and Remote Estimation for the Ornstein-Uhlenbeck Process Through Queues: Age of Information and Beyond

Tasmeen Zaman Ornee; Yin Sun (2021). IEEE/ACM Transactions on Networking. https://doi.org/10.1109/TNET.2021.3078137

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Signal-aware error threshold versus signal-agnostic nonlinear age objective;OU model not universal household dynamics.
- Evidence access: https://arxiv.org/abs/1902.03552
- Zotero: `MJQ7BRUI` (new).

## L051 — The Age of Incorrect Information: An Enabler of Semantics-Empowered Communication

Ali Maatouk; Mohamad Assaad; Anthony Ephremides (2023). IEEE Transactions on Wireless Communications. https://doi.org/10.1109/TWC.2022.3213227

- Cluster: freshness-theory; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Semantics-aware source model and randomized thresholds;error/AoII relationship conditional;not physical household experiment.
- Evidence access: https://arxiv.org/abs/2012.13214
- Zotero: `BG6WPI2U` (new).

## L052 — Literature review as a research methodology: An overview and guidelines

Hannah Snyder (11/2). Journal of Business Research. https://doi.org/10.1016/j.jbusres.2019.07.039

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Systematic/semi-systematic/integrative review approaches;intro/method rationale inspected;match method to interdisciplinary question,avoid cherry-picking.
- Evidence access: https://linkinghub.elsevier.com/retrieve/pii/S0148296319304564
- Zotero: `Q7TYYZ7H` (existing).

## L053 — Analyzing the Past to Prepare for the Future: Writing a Literature Review

Jane Webster; Richard Watson (2002). MIS Quarterly. https://doi.org/10.2307/4132319

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Concept-centric literature synthesis/clear scope and contribution;intro and review-structure guidance inspected;not a formal complete-search protocol.
- Evidence access: https://doi.org/10.2307/4132319
- Zotero: `PTZ8KEAQ` (existing).

## L054 — Guidelines for performing Systematic Literature Reviews in Software Engineering

Barbara Kitchenham; Stuart Charters (2007). EBSE Technical Report EBSE-2007-01. https://www.elsevier.com/__data/promis_misc/525444systematicreviewsguide.pdf

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: 65page technical report version2.3;protocol/selection/quality/extraction inspected by methods worker;not peer-reviewed journal or DT performance evidence.
- Evidence access: https://www.elsevier.com/__data/promis_misc/525444systematicreviewsguide.pdf
- Zotero: `T3XPMNCX` (new).

## L055 — Guidelines for snowballing in systematic literature studies and a replication in software engineering

Claes Wohlin (2014). Proceedings of the 18th International Conference on Evaluation and Assessment in Software Engineering. https://doi.org/10.1145/2601248.2601268

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **full-text-targeted**; supporting/adjacent.
- Extraction: Backward/forward citation-search method;record seed set/iterations/exclusions;citation/seed bias remains.
- Evidence access: https://www.wohlin.eu/ease14.pdf
- Zotero: `UXRVZNTM` (new).

## L056 — PRISMA Extension for Scoping Reviews (PRISMA-ScR): Checklist and Explanation

Andrea C. Tricco; Erin Lillie; Wasifa Zarin; Kelly K. O'Brien; Heather Colquhoun; Danielle Levac; David Moher; Micah D.J. Peters; Tanya Horsley; Laura Weeks; Susanne Hempel; Elie A. Akl; Christine Chang; Jessie McGowan; Lesley Stewart; Lisa Hartling; Adrian Aldcroft; Michael G. Wilson; Chantelle Garritty; Simon Lewin; Christina M. Godfrey; Marilyn T. Macdonald; Etienne V. Langlois; Karla Soares-Weiser; Jo Moriarty; Tammy Clifford; Özge Tunçalp; Sharon E. Straus (2018). Annals of Internal Medicine. https://doi.org/10.7326/M18-0850

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: 20 essential/2 optional reporting items;appropriate scoping-reporting reference,not proof present search is completed systematic scoping review.
- Evidence access: https://doi.org/10.7326/M18-0850
- Zotero: `57QQ7BJ4` (new).

## L057 — The PRISMA 2020 statement: an updated guideline for reporting systematic reviews

Matthew J Page; Joanne E McKenzie; Patrick M Bossuyt; Isabelle Boutron; Tammy C Hoffmann; Cynthia D Mulrow; Larissa Shamseer; Jennifer M Tetzlaff; Elie A Akl; Sue E Brennan; Roger Chou; Julie Glanville; Jeremy M Grimshaw; Asbjørn Hróbjartsson; Manoj M Lalu; Tianjing Li; Elizabeth W Loder; Evan Mayo-Wilson; Steve McDonald; Luke A McGuinness; Lesley A Stewart; James Thomas; Andrea C Tricco; Vivian A Welch; Penny Whiting; David Moher (2021). BMJ. https://doi.org/10.1136/bmj.n71

- Cluster: review-method; relevance: method; priority: 2-support.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Reporting guideline with checklist/flow diagrams;not a guarantee of search completeness or quality.
- Evidence access: https://doi.org/10.1136/bmj.n71
- Zotero: `A3B3FHFI` (new).

## L058 — iFogSim: A toolkit for modeling and simulation of resource management techniques in the Internet of Things, Edge and Fog computing environments

Harshit Gupta; Amir Vahid Dastjerdi; Soumya K. Ghosh; Rajkumar Buyya (2017). Software: Practice and Experience. https://doi.org/10.1002/spe.2509

- Cluster: simulation-tool; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Simulation latency,network,energy,cost;tool not physical DT evidence.
- Evidence access: https://doi.org/10.1002/spe.2509
- Zotero: `N9CDGEKH` (new).

## L059 — EdgeCloudSim: An environment for performance evaluation of edge computing systems

Cagatay Sonmez; Atay Ozgovde; Cem Ersoy (2018). Transactions on Emerging Telecommunications Technologies. https://doi.org/10.1002/ett.3493

- Cluster: simulation-tool; relevance: RQ1,RQ2-inputs,RQ4; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Simulation computation/network/mobility/virtualization;not a measured household DT study.
- Evidence access: https://doi.org/10.1002/ett.3493
- Zotero: `XIZXNME9` (new).

## L060 — Re-design of smart homes with digital twins

V Gopinath; A Srija; C Neethu Sravanthi (2019). Journal of Physics: Conference Series. https://doi.org/10.1088/1742-6596/1228/1/012031

- Cluster: smart-home-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; direct home DT.
- Extraction: Abstract reports comparison with normal IoT;full-text quality/quantitative placement and investment claims remain unverified.
- Evidence access: https://doi.org/10.1088/1742-6596/1228/1/012031
- Zotero: `B5PDSGI2` (new).

## L061 — A Digital-Twin Based Architecture for Software Longevity in Smart Homes

Peter Zdankin; Marco Picone; Marco Mamei; Torben Weis (2022). 2022 IEEE 42nd International Conference on Distributed Computing Systems (ICDCS). https://doi.org/10.1109/ICDCS54860.2022.00070

- Cluster: smart-home-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **abstract**; direct home DT.
- Extraction: Edge longevity twins/dependency-aware updates;simulation and real case;exact gains not verified;not joint placement/cash/freshness study.
- Evidence access: https://doi.org/10.1109/ICDCS54860.2022.00070
- Zotero: `EGRZG4TX` (new).

## L062 — Digital Twin Driven Smart Home: A Feasibility Study

Alireza Asvadi; Andrei Mitriakov; Christophe Lohr; Panagiotis Papadakis (2022). Lecture Notes in Computer Science. https://doi.org/10.1007/978-3-031-09593-1_2

- Cluster: smart-home-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; direct home DT.
- Extraction: Geometry and assistive-robot proof of concept;RMSE0.088m versus Hausdorff1.354m measure geometry,not freshness;single lab;live sensor integration future work.
- Evidence access: https://hal.science/hal-03691144/document
- Zotero: `CRBJPAGK` (new).

## L063 — A Smart Home Digital Twin to Support the Recognition of Activities of Daily Living

Damien Bouchabou; Juliette Grosset; Sao Mai Nguyen; Christophe Lohr; Xavier Puig (2023). Sensors. https://doi.org/10.3390/s23177586

- Cluster: smart-home-dt; relevance: RQ1,RQ3,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; direct home DT.
- Extraction: Synthetic-to-real ADL study;Table14 one-to-one and Table15 many-to-one accuracy differ;single apartment/three subjects;not deployment comparison.
- Evidence access: https://www.ebi.ac.uk/europepmc/webservices/rest/PMC10490763/fullTextXML
- Zotero: `69WD85FB` (new).

## L064 — Performance Evaluation of Smart Home Digital Twins: A Thermal Comfort Case Study

Aminu Eyinavi Isiyaku; Mubarak Aderibigbe; Rakesh Mishra; Anshu Gaur (2026). Journal of Dynamics, Monitoring and Diagnostics. https://doi.org/10.37965/jdmd.2026.1133

- Cluster: smart-home-dt; relevance: RQ1,RQ3,RQ4; priority: 1-core.
- Evidence: **full-text-targeted**; direct home DT.
- Extraction: Occupied residential thermal DT;ESP32/CFD/MATLAB;fast local actuation and6–7minute CFD loop are different endpoints;spatial model agreement not freshness;sensing deployment CE not full TCO;Wilcoxon nonsignificance not equivalence.
- Evidence access: https://ojs.istp-press.com/dmd/article/view/1133
- Zotero: `AEJAEZE5` (existing).

## L065 — Toward an autonomous Smart Home: a three-layer Edge-Fog-Cloud architecture with latency analysis

Hussein Chour; Djamel Eddine Kouicem; Azade Fotouhi; Mouna Ben Mabrouk (2021). 2021 IEEE 22nd International Conference on High Performance Switching and Routing (HPSR). https://doi.org/10.1109/HPSR52026.2021.9481821

- Cluster: smart-home-iot; relevance: RQ1,RQ2-inputs,RQ4; priority: 2-support.
- Evidence: **abstract**; home IoT but not demonstrated DT.
- Extraction: EFC-SH simulated layered workload/latency tradeoffs;not physical DT;no verified effect size or household cost.
- Evidence access: https://doi.org/10.1109/HPSR52026.2021.9481821
- Zotero: `CDT57KCN` (new).

## L066 — Integrating Edge Computing with Internet of Things Systems for Smart Homes

Marwan Al-Dabbagh (2026). International Journal on Perceptive and Cognitive Computing. https://doi.org/10.31436/ijpcc.v12i1.622

- Cluster: smart-home-iot; relevance: RQ1,RQ2-inputs,RQ4; priority: 2-support.
- Evidence: **full-text-targeted**; home IoT but not demonstrated DT.
- Extraction: OMNeT++ cloud-only versus edge-enabled home IoT;latency/bandwidth/CPU/delivery;edge design retains cloud;simulation not physical DT evidence.
- Evidence access: https://journals.iium.edu.my/kict/index.php/IJPCC/article/view/622
- Zotero: `Q84BJNXF` (existing).

## L067 — Survey on smart homes: Vulnerabilities, risks, and countermeasures

Badis Hammi; Sherali Zeadally; Rida Khatoun; Jamel Nebhen (2022). Computers & Security. https://doi.org/10.1016/j.cose.2022.102677

- Cluster: smart-home-security; relevance: foundation; priority: 3-context.
- Evidence: **abstract**; supporting/adjacent.
- Extraction: Smart-home vulnerabilities/risks/countermeasures survey;privacy and reliability context,not measured placement performance.
- Evidence access: https://www.sciencedirect.com/science/article/pii/S016740482200075X
- Zotero: `LZRSIZLU` (existing).
