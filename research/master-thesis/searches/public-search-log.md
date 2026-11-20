# Public search and retrieval log

Date: **2026-11-20 UTC**. Targeted, iterative public scholarly search, not an exhaustive database search. The protocol was documented during the review, **not preregistered**. API ranking is relevance ranking, not study quality. Result-row bounds below are not counts of unique included studies. No Scopus, Web of Science, subscription IEEE Xplore or ACM database Boolean search is claimed.

## Lead's final discovery/gap stress test

Actually executed `GET https://api.crossref.org/works?query=<URL-encoded string>&rows=12` for:

1. `digital twin smart home edge cloud hybrid architecture evaluation`
2. `digital twin cloud edge hybrid smart factory latency comparison`
3. `digital twin synchronization age information smart home`
4. `smart home edge cloud cost performance comparison`

All 48 returned titles/DOIs inspected. Results and title-stage decisions are preserved in [discovery-results.json](discovery-results.json) and [discovery-screening.csv](discovery-screening.csv). Broad Crossref precision was poor: results included figure DOIs, point-cloud geometry and unrelated agriculture. This illustrates why these queries cannot replace fielded database searches. New high-value matches advanced to exact-DOI metadata verification and substantive abstract/full-text inspection: Loubany et al.'s 2025 synchronization review and Ali-Eldin et al.'s edge-performance-inversion study. Other potentially relevant title-only matches remain a transparent follow-up queue, not falsely counted as read or excluded on full-text grounds.

The lead independently rechecked **45 non-arXiv new-candidate DOIs** using `GET https://api.crossref.org/works/<DOI>` (42 from the initial candidate set and three subsequent additions). Normalized title, author, date, venue, type, pages and identifier were extracted. Existing scalable-edge seed was detected as a duplicate during this step. Two arXiv records were independently verified through HTML `citation_title`, `citation_author`, `citation_date` and `citation_arxiv_id` metadata at `https://arxiv.org/abs/2012.06118` and `https://arxiv.org/abs/2307.05888`. These have initial-submission/revision distinctions; do not count a later journal version separately without checking the relationship.

Additional lead retrievals:

- `https://www.ebi.ac.uk/europepmc/webservices/rest/PMC10490763/fullTextXML`: Bouchabou experiment Tables 14/15 inspected to resolve differing extracted accuracy triplets.
- `https://arxiv.org/pdf/2012.06118`: Knebel §§4–6/Table 1 inspected; PDF is revised May 2021 preprint, initially submitted December 2020. Message interval **80 ms** is not the imposed WAN delay.
- `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:10.1038%2Fs41598-024-82154-8&format=json`, then `/PMC11950378/fullTextXML`: Tang platform-evaluation methods/indicators inspected; rail/expert-weighted scoring, not placement latency.
- Crossref/OpenAlex exact DOI `10.1109/ACCESS.2025.3591589`: substantive indexed abstract inspected. The Age of Digital Twin formula has **not** been extracted from full text.
- Crossref/OpenAlex exact DOI `10.1145/3458817.3476142`, then `https://arxiv.org/pdf/2104.14050`: selected introduction, experimental/trace passages and conclusion inspected. Preprint title has expanded subtitle; published DOI title is shorter. “Hidden cost” concerns latency/queueing, not a household cash calculation.

PDF extraction used pypdf where needed; layout/formula loss is possible. No OCR or full proof audit is claimed.

## Benchmarks, cost and methods strand

Executed Crossref `/works?query=<string>&rows=4`:

- `EdgeBench benchmarking edge computing platforms`
- `DeFog fog computing benchmark`
- `smart home edge cloud benchmark latency`
- `digital twin smart home edge cloud`
- `edge cloud computing total cost ownership cost model`
- `cloud home automation local cost edge`
- `Quantifying the Benefits of Edge Computing`
- `Guidelines for Conducting and Reporting Cloud Performance Experiments`
- `Kalibera Jones rigorous benchmarking`
- `Design Science Research Methodology Peffers`
- `digital twin smart home architecture`

Executed Crossref `/works?query.title=<string>&rows=5`:

- `smart home digital twin`
- `digital twins smart homes`
- `edge cloud cost comparison`
- `total cost ownership fog computing`
- `cloud performance evaluation reproducibility`
- `iFogSim`
- `EdgeCloudSim`
- `fog computing edge cloud performance benchmark smart home`
- `Fog computing and the internet of things extend cloud`
- `An empirical performance evaluation of cloud computing services`
- `Methodological Principles for Reproducible Performance Evaluation in Cloud Computing`
- `Costing of Cloud Computing Services A Total Cost of Ownership Approach`
- `iFogSim A toolkit for modeling and simulation`
- `Edge computing versus cloud computing cost`
- `IoTBench micro benchmark`
- `FogBench`
- `smart home edge cloud performance evaluation`
- `Literature review as a research methodology An overview and guidelines`

Followed candidate DOI-exact Crossref retrieval and selected OpenAlex DOI lookups. Indexed abstracts reconstructed from position maps. Exact abstract/full-text evidence depth is in the matrix. A Crossref lookup for Martens initially returned 429/non-JSON; title/OpenAlex checks were used, and the lead's later exact lookup succeeded. Rate-limited requests were spaced/backed off; no access-control bypass.

Full texts inspected in this strand:

| Source              | Public document                                                              | Targeted inspection                                                                                |
| ------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| EdgeBench           | https://arxiv.org/pdf/1811.05948                                             | 6 pp.; §§III–IV/Table I, workloads/setup/metrics/cost                                              |
| DeFog               | https://arxiv.org/pdf/1907.10890                                             | 12 pp.; §§3–4/Tables 1–5, repetitions/stress/selected results; manuscript placeholder DOI not used |
| Han TCO             | https://ital.corejournals.org/index.php/ital/article/download/1871/1709      | 9 pp.; assumptions/example, printed p. 202                                                         |
| Wohlin              | https://www.wohlin.eu/ease14.pdf                                             | 10 pp.; backward/forward snowballing guidance                                                      |
| Kalibera/Jones      | https://kar.kent.ac.uk/33611/45/p63-kaliber.pdf                              | 12 PDF pp. including repository cover; method/cookbook                                             |
| Kitchenham/Charters | https://www.elsevier.com/__data/promis_misc/525444systematicreviewsguide.pdf | 65 PDF pp.; title/date/version, protocol/selection/quality/extraction                              |

Failed full-text attempts: Heinrich repository bitstream/DOI redirect returned challenge HTML; Papadopoulos IEEE accepted-manuscript URL returned non-PDF. These remain abstract-level records. PRISMA-ScR DOI `10.7326/M18-0850` was subsequently abstract-verified; mapping-guidance DOI `10.1016/j.infsof.2015.03.007` had no abstract obtained and was not promoted to evidence. Snyder appeared without abstract in this worker's search, but the **lead** inspected its owner-library full-text introduction; consolidated evidence depth reflects that later reading.

## Freshness/control theory strand

Crossref title searches, first two `rows=2`, subsequent exact matches `rows=1`:

- `Real-time status how often should one update`
- `Age of Incorrect Information A New Performance Metric for Status Updates`
- `Age of Information: An Introduction and Survey`
- `Sampling of the Wiener Process for Remote Estimation over a Channel with Random Delay`
- `Sampling and Remote Estimation for the Ornstein-Uhlenbeck Process through Queues: Age of Information and Beyond`
- `Performance Characterization Using AoI in a Single-loop Networked Control System`
- `The Age of Incorrect Information: an Enabler of Semantics-Empowered Communication`

An initial request batch returned 429; later retries were spaced at 12 seconds. Network-control survey DOI `10.1109/TII.2015.2506545` was metadata-only and not promoted to included evidence.

arXiv API `https://export.arxiv.org/api/query?search_query=<encoded>&max_results=8` exact expressions:

- `ti:"age of information" AND au:Yates`
- `ti:"age of incorrect information" AND au:Maatouk`
- `ti:"Real-time status"`
- `ti:"remote estimation" AND au:Sun`
- `ti:"control" AND au:Champati`
- `ti:"Age of Information" AND ti:"Markov"`

Returned titles/authors/abstracts inspected; matching theory sources retained, duplicate/distant results not counted. A title-only AoII search (`max_results=5`) returned withdrawn/superseded Chen/Ephremides preprints; not counted as independent evidence.

Selected PDF passages inspected from arXiv `1907.06604`, `1707.02531`, `1901.06694`, `2007.08564`; exact section-level depth is in paper notes. OpenAlex exact DOI abstract checks for Kaul 2012 and Maatouk 2020. No full mathematical proof audit or replication.

## Architecture/evaluation/home strand

Crossref `query.bibliographic`, `rows=6`:

- `Psarommatis May digital twin quantitative evaluation`
- `Psarommatis May digital twins assessment`
- `digital twin evaluation framework architecture comparison smart home`
- `digital twin evaluation framework performance assessment fidelity`
- `digital twin smart home architecture`
- `digital twins comparison architectures evaluation`

OpenAlex `search`, `per-page=12`:

- `digital twin smart home`
- `digital twin evaluation framework`
- `digital twin architecture comparison`
- `digital twin assessment quantitative performance metrics`
- `digital twin evaluation fidelity maturity quantitative`
- `digital twin evaluation framework Jones Lugaresi`

Then exact-DOI Crossref/OpenAlex, public-copy discovery and selected backward chaining (Psarommatis references to Chen). Publisher/DOAJ/repository passages used where available. Chukhno 2020 PMC full-text and 2022 Zenodo postprint inspected; runtime migration/compute delay must not be inferred from their numerical placement evaluations. Picone and Psarommatis public-text retrieval was blocked for the worker, but the lead used the **owner-library indexed full texts**; the matrix reflects that stronger evidence.

The home/building strand verified candidate DOI metadata, substantive OpenAlex/institutional abstracts and selected public full texts (Co-zyBench HAL, Clausen SDU, Bouchabou PMC/HAL, Asvadi HAL, Iqbal publisher PDF, Knebel arXiv, Zhang arXiv, Cathey arXiv). A late transfer recovered ten exact home/building discovery queries and their ordered result IDs; see [recovered building discovery log](building-discovery-log.md). The delegated subworkers' complete initial-query logs remain unavailable; **do not invent them or treat this as a perfectly complete audit trail**. Exact identifiers, retrieval URLs, evidence limits and follow-up queries remain available. MDPI/Unica attempts for Desogus returned denial/challenge HTML; Bellavista full text unavailable; both remain abstract-only. Mishra/Alanezi's worker full text was unavailable, but the lead subsequently inspected the owner copy `54ZX9AQJ`.

## Explicit limits and next search round

This session did not perform full citation-network saturation, independent duplicate screening, a complete database-export deduplication flow or formal risk-of-bias scoring. Do not draw a fabricated PRISMA flow from API row counts. The matrix counts the **curated corpus**, not all discoverable papers. Re-run the protocol's Boolean families in university databases, preserve exports and exact exclusion reasons, and forward-citation chase the closest primary studies before making a final novelty claim.
