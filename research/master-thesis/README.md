# Master-thesis literature research

**Topic:** Quantitative evaluation of edge-centric, cloud-centric and hybrid digital-twin architectures in smart-home IoT systems.

**Recommendation:** keep the approved research questions, but narrow the novelty claim to a matched experimental comparison of deployment placement, household monetary cost and independently observed physical/digital state alignment. Picone et al. already compare edge/cloud twins and demonstrate an integrated Smart Home scenario. The thesis should build on this work, not overlook it.

**Current corpus: 99 references — 79 new Zotero records and 20 existing records organized.** Screening depth: 40 targeted-full-text, 58 substantive-abstract, one metadata-only background. The initial 67-source map was extended by 32 relevant sources through one bounded citation-snowballing round (9 targeted-full-text, 23 substantive-abstract); there was no paper-count target. These include methods/surveys, not 99 direct empirical DT comparisons.

Initial review: **2026-11-20 UTC**. Citation-search extension: **2026-11-21 UTC**. This is a documented, multi-strand **structured literature review / evidence map**, with targeted full-text reading. It is **not** a completed exhaustive systematic review, independently double-screened review, or meta-analysis. Public metadata services and open texts have coverage limits; subscription-database searches remain explicit follow-up work. The source notes distinguish metadata, abstract and targeted-full-text screening.

## Current follow-up: grounding, not prototype implementation

**2026-11-24 UTC:** the owner-requested five-step follow-up adds closer competing-study rechecks, a named/contrasted contribution statement, operational definitions of the four measured quantities, a minimal matched lighting scenario and an **unrun** feasibility-assessment specification. No prototype has been built, deployed or tested, and doing so is not part of this task. No new references or Zotero records are added in this phase; corpus counts and historical search ledgers remain unchanged. The evidence matrix/reading notes refine six existing entries; Zotero was not edited, so its earlier research notes retain their original intake dates.

Read the [contrasted gap](gap-and-reading-plan.md#contrasted-gap-and-decision--2026-11-24), [new primary/access rechecks](notes/seed-critical-reading.md#closest-source-rechecks--2026-11-24), and [evaluation grounding](evaluation-design.md). The proposed artifact must earn its value by answering the thesis questions with valid observables, not by accumulating features. Six AI-assisted adversarial passes (three initial, three additionally requested) and a visible objection/revision record support this work; **formal external peer review and supervisor approval have not occurred**. Human review remains an explicit gate. The [additional-review and requirement-coverage checklist](evaluation-design.md#9-additional-owner-requested-reviews-and-requirement-coverage) records the further passes and remaining gaps.

## What to read here

1. **[Literature synthesis](literature-synthesis.md)**: findings, clusters, closest prior work and implications for the approved proposal.
2. **[Evidence matrix — CSV](evidence-matrix.csv)** / [JSON](evidence-matrix.json): 99 records, evidence depth, domain, RQ mapping, reading priority, metric/placement caveats and Zotero keys.
3. **[Paper-by-paper notes](paper-notes.md)** and [critical seed readings](notes/seed-critical-reading.md): what was inspected, what it supports and what it does not.
4. [Protocol](protocol.md): scope, query families, eligibility, extraction criteria and limitations.
5. [Gap and reading plan](gap-and-reading-plan.md): falsification checklist and recommended reading order.
6. [Evaluation design](evaluation-design.md): operational metrics, comparable configurations, workload/network factors, cost boundary and validity threats.
7. [Public search log](searches/public-search-log.md), [library/seed log](searches/owner-library.md), [discovery results](searches/discovery-results.json) and [title-stage decisions](searches/discovery-screening.csv).
8. [Screening and follow-up](screening-and-follow-up.md): exact corpus counts, non-inclusions, unresolved versions and remaining extraction/search work.
9. [Bibliography](bibliography.bib), [Zotero sync notes](zotero-sync.md) and [intake ledger](zotero-intake.json).
10. **[Citation-search procedure](snowballing-process.md)** and **[round-1 findings](snowballing-round-1.md)**: six justified seeds, backward/forward boundaries, citation-index limitations, screening and iteration decisions, [edge ledger](searches/snowball-round-1-edges.csv), [candidate ledger](searches/snowball-round-1-candidates.csv) and [seed/query manifest](searches/snowball-round-1-seeds.json).

Zotero project collection: [Master thesis — edge–cloud smart-home DT literature](https://www.zotero.org/mjrmyr/collections/26VCGR3C), with six thematic subcollections and a citation-round subcollection (`8RP48ITX`). New records are bibliographic entries with evidence links; not every PDF is attached/downloaded. This directory is intentionally self-contained so it can be moved to the dedicated thesis repository without bringing Kaeno application code.

## Five findings that should shape the thesis

- **The closest seed is Picone, not only Minerva—and newer comparison work matters.** Picone supplies implemented EDTs, platform comparisons and integrated edge/cloud home use. The citation extension adds a UniTwin comparative benchmark (abstract-screened; full text pending), residential temporal-fidelity measurements and household upfront-cost estimates. These further narrow novelty; see the round report before making any “first” claim.
- **Latency endpoints are not interchangeable.** A roughly sub-second local control path and a several-minute simulation cycle can coexist in one DT. Broker acknowledgment is not physical actuation.
- **Freshness is not state correctness.** Measure source-timestamped age and independent physical-state error; distinguish desired, reported and physically observed actuator state.
- **Cost efficiency is not household TCO.** Hardware/deployment affordability and HVAC energy savings do not answer the proposal's question about attributable hardware, local electricity and recurring cloud charges.
- **Hybrid is a component/state-authority choice, not a universal third architecture.** Specify the split, the observer, state ownership and recovery policy; avoid attributing software-platform differences solely to placement.

## How to use the review

For a paper cited in the thesis, read the relevant primary text and verify the extracted claim against its measurement definition. Treat “not extracted” as unknown, not as evidence of absence. Use surveys for context and snowballing, not to replace primary-study support for quantitative claims. Do not average reported milliseconds, error rates or cost figures across incompatible tasks and endpoints.

No private PDF annotations or full copyrighted PDFs are committed. Zotero holds bibliographic records; these notes hold the synthesis and screening decisions. Existing Zotero bibliographic fields are not silently corrected; only collection membership is changed where existing papers are grouped for this project.

## Delivery verification

The initial intake verified 47 new and 20 existing records. The citation extension verified another 32 new bibliographic records and 32 original research notes, with all 99 expected root keys and no duplicate normalized DOI. CSV/JSON/intake/BibTeX exports each contain 99 references. The citation audit preserves 755 raw edges and 716 deduplicated discovery keys (including one unresolved index ID), not 716 analyzed studies. See the round report for reconciliation. Relative Markdown links resolve. `npm run check` passed (typecheck, lint, architecture and whole-repository format checks). No Kaeno runtime code changed and no application test result is claimed. These checks validate the deliverable structure/import, not the truth of every paper's result or completeness of the literature search.
