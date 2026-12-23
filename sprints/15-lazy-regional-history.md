# Sprint 15 — Lazy regional history

**Milestone:** 6 · **Depends on:** 13 · **Runs alongside:** 14 · **Unblocks:** 16, 18

## Goal

A region asks which events touch it, builds deterministic descriptors for basins, folds, faults, intrusions and stratigraphic sequences in geological order, and gets the same answer regardless of traversal order.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Event index | `src/core/geology/index.ts` | Built once at the end of world creation from present-day bounds and time; regional queries never replay plate motion; large features use a separate global index |
| Query expansion | `src/core/geology/query.ts` | Queries are widened by maximum feature influence plus the largest accumulated fault or fold displacement |
| Formation-cell generation | `src/core/geology/formation-cells.ts` | Carries the region back into each event's crust frame, generates the features of the formation cells it touches, then carries them forward and clips them to the crust that still holds them |
| Descriptors | `src/core/geology/descriptors/` | Basins, folds, faults, intrusions and stratigraphic sequences; each with a stable ID (eventId, formationCell, kind, index) |
| Ordered application | `src/core/geology/apply.ts` | Events applied in geological order; unconformities and cross-cutting relationships explicit; overlaps resolved by deterministic tie-breaking; composition need not be invertible |
| Collision displacement | `src/core/geology/` | Accumulated displacement recorded for collision shortening, and event bounds widened by it; rigid rotation alone is not trusted in deformed zones |
| Exit tests | `tests/geology/regional.test.ts` | See acceptance |

## Acceptance

- Results do not depend on traversal order *(BUILD_PLAN 6)*.
- Strata and faults continue across cell and face boundaries *(BUILD_PLAN 6)*.
- Features on split crust appear correctly on both sides, with matching halves *(BUILD_PLAN 6)* — the research note's small test agreed at 99.8% of points along a rift with formation cells, and at 5% with present-day cells.
- A fault that has moved far from where it formed lands at its present-day position.
- Descriptors are generated lazily and bounded by conservative extents, and queried through a spatial index.

## Numbers

- Confirms the formation cell level as used in anger (QSC level 7 in the event's crust frame), which was set on the slice in sprint 07.

## Out of scope

- Terrain and drainage refinement (sprint 16).
- Deposits, materials and caves (sprints 18 and 19).
