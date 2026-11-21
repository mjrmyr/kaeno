# Literature review protocol

Status: initial structured scoping review, started 2026-11-20 UTC. This is not a completed exhaustive systematic literature review. The protocol was recorded after seed inspection began, before synthesis and expansion were completed; it is not a preregistration.

## Purpose and questions

Support the approved thesis: quantitative comparison of edge-centric, cloud-centric and hybrid digital-twin deployments in smart-home IoT. Preserve the proposal's RQ1 command-to-physical-action latency, RQ2 private-user monetary total cost, RQ3 digital–physical freshness and state error, RQ4 trade-offs. Resource consumption is a measurement input, not itself monetary cost. Additional perspectives must support, not silently replace, these questions.

## Search design

Use a structured scoping/mapping approach informed by software-engineering review guidance, followed by focused critical reading. Search multiple evidence strata separately so generic edge papers do not masquerade as direct DT evidence.

1. Direct smart-home DT implementations and evaluations.
2. Building/indoor DTs, explicitly distinguishing non-residential buildings.
3. Edge/cloud/hybrid DT architectures and comparative evaluations outside homes.
4. Non-DT smart-home and IoT edge/cloud comparisons, testbeds and benchmarks.
5. Freshness, synchronization, state estimation, performance evaluation and cost methods.
6. DT definitions, review methodology and Design Science Research.

Sources available in this session: owner's Zotero metadata, indexed full texts and annotations; public scholarly metadata/search services and openly accessible publisher/repository material. Crossref is primarily a metadata discovery/verification service, not a substitute for full-text database searching. Record failed or blocked sources. Subscription IEEE Xplore, ACM, Scopus and Web of Science searches remain follow-up work if not directly performed.

### Query families

- ("digital twin" OR "digital twins") AND ("smart home" OR "smart homes" OR residential OR "smart building" OR indoor)
- ("digital twin" OR "digital twins") AND (edge OR fog OR cloud OR hybrid OR continuum) AND (architecture OR deployment OR placement OR offloading) AND (evaluation OR benchmark OR latency OR synchronization)
- ("smart home" OR "smart homes") AND (edge OR fog OR cloud OR hybrid) AND (latency OR performance OR benchmark OR cost)
- ("digital twin" OR IoT) AND ("age of information" OR "age of incorrect information" OR freshness OR "state synchronization" OR "state estimation error")
- (edge OR cloud OR IoT) AND ("total cost of ownership" OR "cost model" OR "monetary cost" OR pricing)

These are logical query families, not claims that every database executed this syntax verbatim. Actual service queries and result bounds belong in the search logs. Use exact-title lookup for the proposal seeds, backward reference chasing and selected forward citation discovery. Search broad years for definitions and methods; emphasize 2020–2026 for applied DT work, without excluding older foundations. English/German working-language scope; no claim of language-neutral coverage.

## Eligibility and screening

Include an identifiable scholarly source if it supports one of the six strata and its title, identifier and relevance can be checked. Retain seminal methodological sources even when not DT-specific. Separate empirical primary studies, simulations, optimization models, architecture proposals, surveys and standards/vendor documentation.

Exclude from the core empirical comparison: unrelated domains without transferable measurement/placement content; duplicate versions; purely visual BIM/digital models without an operational connection when presented as direct bidirectional-DT evidence; generic opinion/commercial claims without reproducible study details. They may remain contextual/background records with explicit labels.

Screen title/metadata, then abstract, then accessible relevant full-text sections. This is one coordinated reviewer workflow, not independent duplicate screening. Borderline sources stay visible with a reason rather than being silently deleted. Deduplicate by normalized DOI, then normalized title/year; merge conference/preprint/journal versions only after checking their relationship.

## Extraction schema

Each core record should capture: stable ID; title; authors; year and online/issue-date ambiguity; venue; DOI/URL; source and search query; evidence depth (metadata, abstract, targeted full-text, full reading); topical cluster; primary/secondary/method classification; home vs non-residential vs industry/network domain; DT definition and actual bidirectional link; component placement (adapter, broker, state store, model, command logic, history); architecture alternatives; hardware/cloud configuration; simulated/emulated/real deployment; workloads/devices; network conditions; synchronization policy; latency endpoints and percentiles; freshness/state-error definition and ground truth; monetary boundary and horizon; resources; reported results and their exact scope; reproducibility; limitations; RQ mapping; reading priority; Zotero key.

A blank field means not extracted/unknown, not that the paper lacks it. Never infer a measured result from a title or abstract. Do not pool percentage improvements across incomparable baselines.

## Quality and gap assessment

Assess rather than average away: operational DT validity; same-function placement comparison; hardware/software/configuration transparency; workload/network disclosure; independent physical ground truth; timing boundaries and clock error; repetitions/uncertainty; cost assumptions; accessible artifacts. Do not assign numerical quality scores without actually extracting these criteria.

A direct gap-closing study would need: residential smart-home context; operational DT; all three explicitly defined placements; same application/model/workload; measured command-to-physical-action latency; private-user cost over a stated horizon; freshness plus physical-state error; controlled network conditions. Partial matches matter and may narrow novelty. Absence from this initial corpus is not proof of worldwide absence.

## Reporting and reproducibility

Keep an evidence matrix, exact search logs, full-text reading notes, unresolved references, and a synthesis that distinguishes source findings from thesis recommendations. Preserve raw bibliographic responses privately during research; do not commit the owner's unrelated Zotero records, complete copyrighted full texts, or raw annotation export. Commit concise paraphrases, bibliographic identifiers and only minimal attributed quotations when necessary. Record new Zotero additions and failures; avoid duplicates and preserve existing records. A future PRISMA-style flow can be produced only from actual retrieval/screening counts, not invented retrospectively.

## Executed citation-search extension — 2026-11-21

After the initial map, the owner requested backward and forward citation searching. The [citation-search procedure](snowballing-process.md) records six seed rationales, exact directions/sources, DOI/title/version deduplication, actual evidence-depth screening, index/bibliography cross-checks and the one-round boundary. The [round report](snowballing-round-1.md) gives executed results; the [seed/query manifest](searches/snowball-round-1-seeds.json), [edge ledger](searches/snowball-round-1-edges.csv) and [candidate ledger](searches/snowball-round-1-candidates.csv) retain the audit trail.

This was an extension of an iterative structured review, not retrospective preregistration. It produced 755 raw edge entries (713 indexed, 42 manuscript-only); one index ID had no resolved title. Deduplication yields 716 discovery keys including that unresolved ID, not 716 substantively analyzed papers. Thirty-two sources were added after relevance screening and a fresh library deduplication. Newly included works were not recursively expanded, Minerva's forward set was not searched, and no citation-saturation claim is made. See the round report for retrieval errors, repeated bibliography entries, version checks and explicit full-text access gaps.
