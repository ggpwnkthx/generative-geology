# Sprint 07 — Slice verification (milestone 3a exit)

**Milestone:** 3a · **Depends on:** 06 · **Unblocks:** 09, 10 · **Status:** not started

## Goal

Every milestone 3a exit item is a named, repeatable test on the slice, and the numbers assigned to 3a are confirmed or revised with measurements.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Cross-runtime product hashes | `tests/cross-runtime/slice-hashes.test.ts` | Product hashes match across all tested runtimes |
| Two-instance test | `tests/service/two-instances.test.ts` | One instance on x64 and one on ARM64 give identical hashes without sharing generated data |
| Cache-independence test | `tests/determinism/cache-independence.test.ts` | A patch has the same hash generated with empty caches as after everything around it is refined; randomized request order and worker counts |
| Domain join test | `tests/drainage/domain-join.test.ts` | The two domains and their sub-basins join without visible artificial ridges and give the same result in any order |
| Seam tests | `tests/drainage/seams.test.ts` | No seam at the shoreline, at the seaward edge of the coastal domain, or where patches cross a tier cut-off |
| Edit locality test | `tests/service/edit-keys.test.ts` | A dig changes the keys of only the products that read the changed bricks or fluid levels, including through their halo, against the revisions v0 index |
| Tier cut-off derivation | `tests/terrain/tier-cutoffs.test.ts`, `docs/numbers.md` | The cut-off levels are recomputed from each tier's declared amplitude limit and the visible-error budget; the test fails if the table in `tiers.ts` disagrees with the derivation; the derived levels replace the provisional 6 and 8 if they differ. The slice runs the `dev` profile, so what is derived and recorded here is the `dev` cut-off. The derivation rule — a patch's level alone fixes its tiers — is what the freeze fixes; the `release` levels are derived in sprint 14, once `release` amplitude limits exist |
| Geology tests | `tests/geology/slice.test.ts` | The fault is at its present-day position; the two halves of the vein match; a tunnel joining cave and flooded cavity gives both one fluid level |
| Numbers update | `docs/numbers.md` | Planet radius, drainage domain, sub-basin, coastal domains, tier cut-offs, formation cell, render patch, excavation brick and smallest cave passage confirmed or revised, each with the measured value, the reason and the source |
| Freeze-readiness review | `docs/reviews/freeze-readiness-3a.md` | Lists every contract that is still unsettled, so sprint 10 knows what it is freezing; states that the cut-off levels are profile parameters and that the frozen item is the derivation rule |

## Acceptance

All milestone 3a exit items pass: cross-runtime hashes; cache-independent patch hashes; unchanged reloaded tunnel; edit key locality; order-independent domain joins; no seams at shoreline, seaward edge or tier cut-off; identical hashes from two instances on different architectures with no shared data; fault at its present-day position; matching vein halves; one deposit code for cave and cavity; one fluid level after the join; numbers confirmed or revised *(BUILD_PLAN 3a)*.

## Numbers

- Confirms: `Planet radius`, `Drainage domain`, `Sub-basin`, `Formation cell`, `Render patch`, `Excavation brick`, `Smallest cave passage`, `Tier cut-offs`.
- Estimates: `Coastal domains`, `Frame time`, `Drainage refinement`.
- The tier cut-offs confirmed here are the `dev` values, derived from `dev` amplitude limits; the `release` levels are derived in sprint 14.

## Out of scope

- The hosted half of the vertical slice (sprints 08 and 09). The contracts freeze only after both halves pass.
