# Backward and forward citation searching

## Purpose and scope

Extension requested by the owner after the initial 67-source evidence map. This is **citation snowballing**, informed by Wohlin (2014), not a target-number exercise. The aim is to discover relevant antecedents and subsequent work that keyword searches missed, especially studies that challenge the working gap or supply better measurement methods.

Extension retrieval date: **2026-11-21 UTC**, confirmed by the execution clock. The initial evidence-map work was dated 2026-11-20; that earlier date must not be reused for this citation-search round. This procedure is documented during this extension, not retrospectively described as a preregistered protocol. The original protocol remains iterative and its earlier search limitations still apply.

## Seed rationale

Select seeds by their role, not citation popularity alone:

| Seed                                            | Citation directions         | Rationale                                                                                 |
| ----------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------- |
| Picone 2023, `10.1145/3573206`                  | Backward and forward        | Closest implemented edge/cloud/home DT architecture and comparison                        |
| Bellavista 2024, `10.1016/j.future.2024.03.052` | Backward and forward        | Continuum implementation choices, entanglement and runtime effects                        |
| Isiyaku 2026, `10.37965/jdmd.2026.1133`         | Backward and forward        | Direct residential thermal DT and evaluation endpoints                                    |
| Knebel, arXiv `2012.06118`                      | Backward and forward        | Explicit three-placement communication experiment and version/publication check           |
| Loubany 2025, `10.1109/ACCESS.2025.3591589`     | Backward and forward        | Current DT synchronization-metric review; find earlier definitions and newer alternatives |
| Minerva 2020, `10.1109/JPROC.2020.2998530`      | Backward only in this round | Foundational DT definitions and architecture cited by the owner's starting paper          |

Minerva has approximately 998 indexed citing works in the retrieved snapshot. Its forward set is intentionally **not searched in this round**, rather than silently sampling popular/recent hits and claiming complete forward coverage. The more focused seeds provide bounded forward searches. These six seeds do not represent every part of the corpus: household cost and non-DT benchmarking citation chains remain candidates for another iteration.

## Reproducible operations

1. Resolve each seed by exact DOI through `https://api.openalex.org/works/https://doi.org/<DOI>`. Preserve work ID, reference IDs and cited-by count from the dated snapshot.
2. **Backward:** retrieve the works in `referenced_works`. Batch metadata with `/works?filter=openalex:W1|W2|...&per-page=100`. Resolve missing/merged IDs individually and record aliases, failures and canonical deduplication. Supplement reference-index omissions with the seed's Crossref reference list and accessible paper bibliography where available. An index returning zero references does not mean the paper has none.
3. **Forward:** request `/works?filter=cites:<seed-work-id>&per-page=100&page=N`, paging through all available matches for each focused seed. Record the exact filter, result count and pages; do not substitute an ordinary keyword search for a citation query.
4. Preserve **edges** as well as papers: seed, direction, citing work, cited work, discovery service, date and index-verification status. A work reached from two seeds is one source with two provenance edges, not two studies.
5. Screen all retrieved titles against the approved topic. Check substantive abstracts for plausible candidates; inspect relevant full-text sections when accessible and decision-relevant. Record exclusions/deferrals at the actual depth used. A title-only exclusion is not a full-text appraisal.
6. Deduplicate against the existing 67-source corpus and the wider Zotero inventory using normalized DOI, then normalized title and version/publication relationships. arXiv and journal versions are not independent studies. Check mismatched DOI spelling and author/year metadata before import.
7. For selected sources, record bibliographic metadata, evidence depth, RQ/cluster, contribution, limitations, seed and direction. Add verified new records to Zotero and append stable rows to the evidence matrix. Do not silently upgrade abstract-only work to full-text analysis.

OpenAlex reference edges are **discovery evidence**, not infallible bibliography matches. Incorrect edition resolution, DOI typos, merged IDs and apparent later-than-seed references require verification. Cross-check important backward edges against the actual seed text where possible. Keep future-issue/online-date ambiguity explicit; a DOI containing 2026 does not by itself establish a 2026 publication date.

## Round boundary and stopping rule

This extension performs **one bounded indexed citation expansion of the selected directions**, followed by eligibility screening and targeted evidence extraction. It does not recursively expand every newly included paper. Stop this operational round after the retrieved focused forward sets and selected backward sets are screened, with failures and unresolved candidates recorded. Then assess whether a second frontier is warranted by unresolved questions, newly discovered close studies and conceptual redundancy.

This is **not citation saturation** and not proof of completeness. There is no paper-count target. A second round should prioritize the most consequential new findings and undercovered cost/household evidence, rather than automatically expanding every peripheral theory citation.

## Reporting

Keep seed/direction counts, retrieval limits, candidate decisions, accepted additions, duplicates and version corrections separate. Update the synthesis even when a source weakens novelty. Distinguish index counts, unique sources, substantive abstract screening and targeted full-text analysis. Do not pool these into an inflated “papers analyzed” number. The round report and ledgers will record actual results after retrieval and screening finish.

## Executed results

See [round 1 results](snowballing-round-1.md) and its linked ledgers. The initial review has now been extended to 99 references. One indexed backward ID remained unresolved; complete traversal of the selected true paper bibliographies is not claimed, and Minerva forward citations remain outside this round.
