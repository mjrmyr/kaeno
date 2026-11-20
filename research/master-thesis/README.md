# Master-thesis literature research

**Topic:** Quantitative evaluation of edge-centric, cloud-centric and hybrid digital-twin architectures in smart-home IoT systems.

**Recommendation:** keep the approved research questions, but narrow the novelty claim to a matched experimental comparison of deployment placement, household monetary cost and independently observed physical/digital state alignment. Picone et al. already compare edge/cloud twins and demonstrate an integrated Smart Home scenario. The thesis should build on this work, not overlook it.

**Delivered corpus: 67 sources — 47 new Zotero records and 20 existing records organized.** Screening depth: 31 targeted-full-text, 35 substantive-abstract, one metadata-only background. These include methods/surveys, not 67 direct empirical DT comparisons.

Review date: **2026-11-20 UTC**. This is a documented, multi-strand **structured literature review / evidence map**, with targeted full-text reading. It is **not** a completed exhaustive systematic review, independently double-screened review, or meta-analysis. Public metadata services and open texts have coverage limits; subscription-database searches remain explicit follow-up work. The source notes distinguish metadata, abstract and targeted-full-text screening.

## What to read here

1. **[Literature synthesis](literature-synthesis.md)**: findings, clusters, closest prior work and implications for the approved proposal.
2. **[Evidence matrix — CSV](evidence-matrix.csv)** / [JSON](evidence-matrix.json): 67 records, evidence depth, domain, RQ mapping, reading priority, metric/placement caveats and Zotero keys.
3. **[Paper-by-paper notes](paper-notes.md)** and [critical seed readings](notes/seed-critical-reading.md): what was inspected, what it supports and what it does not.
4. [Protocol](protocol.md): scope, query families, eligibility, extraction criteria and limitations.
5. [Gap and reading plan](gap-and-reading-plan.md): falsification checklist and recommended reading order.
6. [Evaluation design](evaluation-design.md): operational metrics, comparable configurations, workload/network factors, cost boundary and validity threats.
7. [Public search log](searches/public-search-log.md), [library/seed log](searches/owner-library.md), [discovery results](searches/discovery-results.json) and [title-stage decisions](searches/discovery-screening.csv).
8. [Screening and follow-up](screening-and-follow-up.md): exact corpus counts, non-inclusions, unresolved versions and remaining extraction/search work.
9. [Bibliography](bibliography.bib), [Zotero sync notes](zotero-sync.md) and [intake ledger](zotero-intake.json).

Zotero project collection: [Master thesis — edge–cloud smart-home DT literature](https://www.zotero.org/mjrmyr/collections/26VCGR3C), with six thematic subcollections. New records are bibliographic entries with evidence links; not every PDF is attached/downloaded. This directory is intentionally self-contained so it can be moved to the dedicated thesis repository without bringing Kaeno application code.

## Five findings that should shape the thesis

- **The closest seed is Picone, not only Minerva.** Minerva supplies DT definitions; Picone supplies implemented EDTs, platform comparisons and integrated edge/cloud home use. A narrow replication/extension can be stronger than a sweeping “first” claim.
- **Latency endpoints are not interchangeable.** A roughly sub-second local control path and a several-minute simulation cycle can coexist in one DT. Broker acknowledgment is not physical actuation.
- **Freshness is not state correctness.** Measure source-timestamped age and independent physical-state error; distinguish desired, reported and physically observed actuator state.
- **Cost efficiency is not household TCO.** Hardware/deployment affordability and HVAC energy savings do not answer the proposal's question about attributable hardware, local electricity and recurring cloud charges.
- **Hybrid is a component/state-authority choice, not a universal third architecture.** Specify the split, the observer, state ownership and recovery policy; avoid attributing software-platform differences solely to placement.

## How to use the review

For a paper cited in the thesis, read the relevant primary text and verify the extracted claim against its measurement definition. Treat “not extracted” as unknown, not as evidence of absence. Use surveys for context and snowballing, not to replace primary-study support for quantitative claims. Do not average reported milliseconds, error rates or cost figures across incompatible tasks and endpoints.

No private PDF annotations or full copyrighted PDFs are committed. Zotero holds bibliographic records; these notes hold the synthesis and screening decisions. Existing Zotero bibliographic fields are not silently corrected; only collection membership is changed where existing papers are grouped for this project.

## Delivery verification

Zotero write responses and a fresh collection read confirmed 47 new and 20 existing records, with all expected keys and no duplicate normalized DOI. CSV/JSON/intake/BibTeX exports each contain 67 records; relative Markdown links resolve. `npm run check` passed (typecheck, lint, architecture and whole-repository format checks). No Kaeno runtime code changed and no application test result is claimed. These checks validate the deliverable structure/import, not the truth of every paper's result or completeness of the literature search.
