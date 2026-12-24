# Sprint 14 — Coarse climate, drainage, domains and river-level histories

**Milestone:** 5 · **Depends on:** 13 · **Unblocks:** 16, 19 · **Status:** not started

## Goal

The global time loop also runs sea level, precipitation, coarse drainage, erosion and deposition; the finished snapshot is divided into bounded drainage domains; and every domain stores one river-level history traced through plate motion and rock uplift.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Sea level and precipitation | `src/core/tectonics/climate.ts` | Sea level chosen from a target ocean fraction at each step; precipitation from latitude and distance from the ocean, reduced behind mountains |
| Coarse drainage | `src/core/drainage/global.ts` | Drainage ordering over the global samples each step; closed basins are valid outlets |
| Coarse erosion and deposition | `src/core/tectonics/erosion.ts` | Runs inside the global time loop, so basins fill with sediment from the same history that erodes the mountains; eroded, deposited and ocean-exported volumes are accounted |
| Domain division | `src/core/drainage/domains.ts` | Global drainage graph divided into bounded domains of about 32 samples; every domain reaches the sea or a named closed basin |
| Coastal extension | `src/core/drainage/coastal.ts` | A domain that reaches the sea also takes in the seabed beside it, out to about 200 m depth and at least 1 and at most 2 global samples beyond the shore; those samples count toward the domain's ~32; below sea level refinement lays down sediment and shapes the slope but carves no rivers |
| River-level history | `src/core/drainage/river-levels.ts` | For each domain outlet: follow its crust backward through lineage links and plate rotations, read elevation and rock uplift at each step, add all uplift since, stop when the crust formed or last rose above sea level; one history per domain |
| Per-step discard | `src/core/tectonics/` | Temporary per-step values are discarded once histories are stored; the stored histories take about 8 MB rather than about 250 MB |
| Snapshot integration | `src/core/tectonics/snapshot.ts` | Domains, coastal extension and river-level histories are part of the snapshot and its hash |
| Exit tests | `tests/drainage/global.test.ts`, `tests/drainage/river-levels.test.ts` | See acceptance |
| Plausibility metrics, surface | `tests/geology/plausibility.test.ts`, `docs/measurements/plausibility.md` | Hypsometric curve, land and ocean fraction, drainage density, closed-basin fraction, and the fraction of the land surface whose river-level histories are usable — each recorded against the calibration targets from sprint 13 |
| Mass-balance tolerance | `docs/numbers.md` | The tolerance is stated as a number, per step and cumulative, for eroded versus deposited plus exported volume, set from the measurement noise of the coarse erosion budget; the measured imbalance is recorded beside it. The row is *Definition pending* until this sprint states it |
| Release tier cut-offs | `tests/terrain/tier-cutoffs.test.ts`, `docs/numbers.md` | The cut-off levels are re-derived from the `release` profile's amplitude limits, now that the global model exists; the sprint 07 test runs against the `release` profile, and the `release` levels are recorded beside the `dev` levels derived in sprint 07 |
| First expert review | `docs/reviews/geology-review-1.md` | A geological expert reviews the global model, the domain division and the traced river-level histories, including the two approximations in research note 02 — the present outlet standing in for earlier drainage, and a domain rising as one block — before any cave generator is built on them |
| Geology checkpoint | `docs/decisions/0007-geology-go-no-go.md` | Records whether the global model and the river-level histories are sound enough to continue; a rejection here changes sprints 15–19 rather than being discovered in sprint 19 |

## Acceptance

- `snapshotHash` matches across tested runtimes and worker counts *(BUILD_PLAN 5)*.
- Crust area and eroded/deposited volume balance within the tolerance stated in the numbers table *(BUILD_PLAN 5)*.
- Every drainage domain reaches the sea or a named closed basin *(BUILD_PLAN 5)*.
- Shorelines lie inside domains rather than on their edges, except in straits too narrow to allow it *(BUILD_PLAN 5)*.
- Every river-level history follows its crust through plate motion and starts at a valid time *(BUILD_PLAN 5)*.
- In a test where a river cuts down exactly as fast as the rock rises, older levels come out progressively higher rather than all the same *(BUILD_PLAN 5)*.
- Time and size limits are met *(BUILD_PLAN 5)*.
- The surface plausibility metrics are recorded against the calibration targets, and the first expert review is on record with its findings.
- The geology checkpoint is held: either the global model and river-level histories are accepted for the cave and deposit work, or the plan changes here.

## Numbers

- Confirms: `History`, `Global samples`, `Coastal domains`, `World creation`, `Global snapshot`, `Tier cut-offs`, `Mass-balance tolerance`, `Plausibility targets`, `Cost per world creation`.
- The mass-balance tolerance is stated here as a number, the plausibility targets in decision record 0006, and the tier cut-offs as the `release` levels.

## Out of scope

- Domain and sub-basin refinement (sprint 16).
- Cave levels from these histories (sprint 19).
- Uneven uplift inside a domain: the risk is checked here by comparing uplift across each domain's samples; if it varies quickly, extra histories are stored for those domains.
