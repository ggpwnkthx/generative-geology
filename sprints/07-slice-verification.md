# Sprint 07 — Slice verification (milestone 3a exit)

**Milestone:** 3a · **Depends on:** 06 · **Unblocks:** 09, 10 · **Status:** in progress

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

## Completion record

**In progress, not closed.** Two of the twelve acceptance items need a CI run that does not exist yet: the
cross-runtime hashes, and the identical hashes from an x64 and an ARM64 instance. The other ten are shown.
The slice tests are `5fa362d` to `1cb93e5`, the tier cut-offs and the measurements `9d810b2` and
`a479c64`, and the freeze-readiness review comes with this record.

**No CI run covers this work yet, so nothing in it has run on ARM64, in Firefox, in WebKit or in
Safari.** The latest run is [51693952255](https://github.com/ggpwnkthx/generative-geology/actions/runs/51693952255)
at `64f5f09`, from before sprint 06. The evidence below is from one x64 Linux machine on 2026-12-25: Bun
1.5.0 with typecheck, lint, the numbers check, the build and all 1,104 tests in 79 files, and Node 24.24.0 for
the second engine. The page checks were not run for this record.

### What is missing

| Item | What has to run | It passes when |
|---|---|---|
| Cross-runtime hashes | The CI jobs `cross-runtime` (Bun and Node, x64 and ARM64) and `cross-runtime-browsers` (Chromium, Firefox, WebKit). Safari, which `docs/numbers.md` counts among the tested runtimes, runs only on the weekly schedule or by `workflow_dispatch` | `cross-runtime (compare)` passes with the five `slice-` rows from every leg, Safari's included |
| Identical hashes from two instances on different architectures | The CI job `two-instances` on both runners | `two instances (compare)` passes |

A push to `main`, a pull request or a manual run starts them. A manual run covers Safari too. When both have passed,
the status here and in the index changes to complete, with the run's number.

### Deliverables

| Artifact | Evidence |
|---|---|
| Cross-runtime product hashes | `tests/cross-runtime/slice-hashes.test.ts`: Bun and Node on x64 agree on each product. It also shows that the comparison in CI fails when one leg differs in any slice row. **The other legs have not run** |
| Two-instance test | `tests/service/two-instances.test.ts`: two service processes with nothing in common agree on over 100 products, each made by itself. **Both on x64** |
| Cache-independence test | `tests/determinism/cache-independence.test.ts`: empty caches, refined surroundings, shuffled order, a store that forgets, and a service with 1, 2 and 5 workers |
| Domain join test | `tests/drainage/domain-join.test.ts` |
| Seam tests | `tests/drainage/seams.test.ts`; each measure is shown to find a seam that is put there |
| Edit locality test | `tests/service/edit-keys.test.ts` |
| Tier cut-off derivation | `tests/terrain/tier-cutoffs.test.ts`, `src/core/terrain/cut-offs.ts`. The levels are fields of the profile, not a table in `tiers.ts`. The derivation gives 6 and 8 for `dev`, as they were |
| Geology tests | `tests/geology/slice.test.ts` |
| Numbers update | `docs/numbers.md`, measured by `tests/measure/slice.ts` into `docs/measurements/sprint-07-slice-x64.json` |
| Freeze-readiness review | `docs/reviews/freeze-readiness-3a.md` |

### Acceptance

| Item | Evidence |
|---|---|
| Cross-runtime hashes | **Not shown.** Bun and Node agree on x64: `tests/cross-runtime/slice-hashes.test.ts` |
| Cache-independent patch hashes | `tests/determinism/cache-independence.test.ts` |
| Unchanged reloaded tunnel | `tests/persistence/restart.test.ts` |
| Edit key locality | `tests/service/edit-keys.test.ts` compares the keys that changed with the products that changed, for a shaft that lets water in, a tunnel's portal and an opening in the seabed |
| Order-independent domain joins | `tests/drainage/domain-join.test.ts` refines both domains and their sub-basins in three orders, and finds no ridge above 2 m along the joins |
| No seams at shoreline, seaward edge or tier cut-off | `tests/drainage/seams.test.ts`, for both cut-offs |
| Identical hashes from two instances on different architectures with no shared data | **Not shown.** Two instances on x64 agree: `tests/service/two-instances.test.ts` |
| Fault at its present-day position | `tests/geology/slice.test.ts` |
| Matching vein halves | `tests/geology/slice.test.ts` |
| One deposit code for cave and cavity | `tests/geology/slice.test.ts` exchanges their histories, and their contents change places |
| One fluid level after the join | `tests/geology/slice.test.ts` |
| Numbers confirmed or revised | All eight rows have a measured value, a reason and a source in `docs/numbers.md`. Two are confirmed in part: the drainage domain for the size of its job only, and the cut-offs for `dev` only, as this sprint has it |

### Carried forward

- **The CI run**, as above.
- **The contracts are not ready to freeze.** The review lists seven decisions to take before sprint 10.
- **Five faults found by the review**, none of them reached by the slice. An unconfirmed edit is dropped when the edit
  schema or protocol version changes; cavities that a younger fault has moved hold water at the wrong level,
  are listed at the wrong height, and stay one space when cut in two; a network's ID is not checked against its place.
- **No deposit in the slice is cut by a younger fault**, so no test covers that.
- **A `release` domain has not been made.** Its size and cut-offs are sprint 14's.
- **Frame time and refinement are estimates**, on x64 and without a real graphics card. Streaming misses its 4 ms and
  digging the 50 ms on the main thread already. Sprints 11, 12 and 17.

## Numbers

- Confirms: `Planet radius`, `Drainage domain`, `Sub-basin`, `Formation cell`, `Render patch`, `Excavation brick`, `Smallest cave passage`, `Tier cut-offs`.
- Estimates: `Coastal domains`, `Frame time`, `Drainage refinement`.
- The tier cut-offs confirmed here are the `dev` values, derived from `dev` amplitude limits; the `release` levels are derived in sprint 14.

## Out of scope

- The hosted half of the vertical slice (sprints 08 and 09). The contracts freeze only after both halves pass.
