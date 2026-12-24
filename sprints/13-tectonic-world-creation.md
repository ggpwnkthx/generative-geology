# Sprint 13 — Tectonic world-creation core

**Milestone:** 5 · **Depends on:** 05, 10 · **Unblocks:** 14, 15 · **Status:** not started

## Goal

A deterministic coarse simulation runs as a world-creation job on the service and produces a versioned global snapshot with a stable hash, an ordered event log in crust coordinates, plate rotations and crust lineage.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Plate model | `src/core/tectonics/plates.ts` | Seeded plate angular velocities; local tangent velocity from v = ω × (R p); relative normal and tangent components at boundaries with a specified orientation |
| Crust state | `src/core/tectonics/crust.ts` | Crust type, thickness and age per sample; stable crust IDs; resampling records which earlier sample each new one came from |
| Boundary classification | `src/core/tectonics/boundaries.ts` | Convergent, divergent and transform from relative motion; subduction polarity, deformation, heat and age from explicit approximate rules, documented as approximations |
| Crust creation and loss | `src/core/tectonics/` | Ocean-crust generation, rifting, subduction and collision shortening at the frequencies the timing spike used |
| Uplift | `src/core/tectonics/uplift.ts` | Rock uplift recorded at every step for every sample, separately from surface elevation |
| Event log | `src/core/tectonics/events.ts` | Ordered events with (step, ordinal), crust ID, crust-frame geometry, bounds and parameters; rift children inherit earlier events and formation cells clipped to their own area; merged crust keeps its ID and follows the new plate; events on subducted crust are retired |
| Plate rotations | `src/core/tectonics/rotations.ts` | Per-step normalized quaternion per plate; composition moves an event from its own time to the present |
| Temporary per-step state | `src/core/tectonics/` | Per-step elevation and rock uplift for every sample, plus resample provenance; discarded after world creation |
| World-creation job | `src/service/jobs/world-creation.ts` | Runs deterministically regardless of worker count; reports progress; can be cancelled; one world creation at a time per user |
| Snapshot | `src/core/tectonics/snapshot.ts` | Serialized global snapshot with `snapshotHash`; the same descriptor always gives the same hash |
| Determinism tests | `tests/determinism/snapshot.test.ts` | `snapshotHash` matches across tested runtimes and worker counts; randomized step ordering inside a step does not change the result |
| Plausibility metrics, tectonics | `tests/geology/plausibility.test.ts`, `docs/measurements/plausibility.md` | Plate count and angular-speed distribution, boundary-class fractions, crust area and age distribution, and elevation statistics by tectonic setting, each recorded against the calibration targets below |
| Calibration targets | `docs/decisions/0006-calibration-targets.md` | States what the parameters aim at — the ranges a plausible planet should land in — so that "calibration" has a definition and a later retune has something to compare against. This settles the *Definition pending* plausibility-targets row in `docs/numbers.md`; the metrics are measured against it here and in sprint 14 |

## Acceptance

- `snapshotHash` matches across tested runtimes and worker counts *(BUILD_PLAN 5, first half)*.
- Progress and cancel work, and a cancelled creation leaves no partial world behind.
- Every event carries enough information to be placed at its present-day position without replaying plate motion.
- Temporary per-step state is released after creation, and peak memory stays within the estimate from sprint 05.
- The tectonics plausibility metrics are recorded against stated calibration targets. Determinism and balance do not establish plausibility, and this sprint does not claim it.

## Numbers

- None estimated or confirmed here. Global samples and history are as decided in sprint 05; world creation and snapshot size are confirmed in sprint 14.
- States the plausibility targets, which the numbers table holds as *Definition pending* until this sprint's decision record.

## Out of scope

- Sea level, precipitation, drainage, erosion, domains and river-level histories (sprint 14).
- Regional descriptors and the event index (sprint 15).
- Any claim of geological realism: this sprint's output is deterministic and balanced, not validated. The first expert review is in sprint 14.
