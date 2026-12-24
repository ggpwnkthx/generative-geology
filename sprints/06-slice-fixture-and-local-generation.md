# Sprint 06 — Slice fixture and local generation path

**Milestone:** 3a · **Depends on:** 03, 04 · **Unblocks:** 07 · **Status:** not started

## Goal

One small hand-written region runs end to end on a local service without sign-in: plates, a fault, a split vein, a river, a cave, a flooded cavity and a tunnel across a cube-face edge, served as patches and bricks through the real core.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Slice snapshot fixture | `tests/fixtures/slice/` | Two plates that have moved, one old fault, one ore vein whose halves a rift has carried apart, one river, one drained cave with an entrance (uplift has raised it above the river), one flooded cavity near enough to reach from the cave by digging, one tunnel crossing a cube-face edge; built under the `dev` parameter profile |
| Slice drainage fixture | `tests/fixtures/slice/drainage.json` | A hand-written global drainage graph with two adjacent domains, one of them coastal, each split into sub-basins |
| Surface and volume sampling | `src/core/terrain/surface/`, `src/core/terrain/volume/` | `sampleSurfaceBatch`, `sampleSurfaceLod`, `sampleVolumeBatch`, `heightBounds`, `queryFeatures`, `requestPatch` and `applyEdit` exist and run on the fixture |
| Tier handling | `src/core/terrain/tiers.ts` | A patch's level alone fixes which tiers it uses; the cut-offs are provisional (global alone up to level 5, domain detail from level 6, sub-basin detail from level 8) until sprint 07 derives them from the amplitude limits. The cut-off levels are profile parameters read from the profile, never constants in code |
| Amplitude limits | `src/core/terrain/stages.ts` | Every detail stage declares its amplitude limit and clamps to it; removing a declaration fails a test, so bounds cannot silently loosen |
| Shared deposit code | `src/core/deposits/` | The cave and the flooded cavity are produced by the same deposit code path, differing only in descriptor and fill history |
| Drainage fixture support | `src/core/drainage/` | Reads the hand-written graph, resolves domain and sub-basin IDs, and joins the two domains |
| Service wiring | `src/service/http/`, `src/service/jobs/` | Serves slice patches, bricks and feature sets; identical requests share a job; aborting cancels interest; edits run on the revisions v0 index from sprint 03 |
| Fixed-LOD streaming | `src/viewer/streaming/` | Simple streaming at a fixed level, with patches requested on both sides of each tier cut-off |
| Save and reload | `src/service/persistence/` (fixture state only) | Save, clear all caches, restart the service, reload: the same world comes back |

## Acceptance

- The slice generates and draws locally with no sign-in, including patches on both sides of each tier cut-off.
- Every stage declares an amplitude limit and clamps to it; a missing declaration fails a test.
- The cave and the flooded cavity come from the same deposit code *(BUILD_PLAN 3a)*.
- The reloaded tunnel is unchanged after a restart with cleared caches *(BUILD_PLAN 3a)*.
- The fixture is small enough to regenerate in seconds, so every later test can rebuild it from scratch.
- The fixture's `dev` parameters match the profiles table in `docs/numbers.md`: the domain and sub-basin job sizes are the same as `release` (~27,000 and ~52,000 samples), so the refinement code is exercised at the sizes the budget rows are written for.

## Numbers

- None estimated or confirmed here; the 3a rows are confirmed in sprint 07 against this slice.

## Out of scope

- Real tectonics, real drainage, real caves (sprints 13–19). The slice is hand-written on purpose: geometry faults must be found before breadth is built.
- Hosting, sign-in and limits (sprint 08).
