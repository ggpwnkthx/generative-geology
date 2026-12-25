# Sprint 06 — Slice fixture and local generation path

**Milestone:** 3a · **Depends on:** 03, 04 · **Unblocks:** 07 · **Status:** complete, closed 2026-12-25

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

## Completion record

Closed on 2026-12-25. The viewer half, the page checks and the demo are `b4e5b4f` to `8142cdd`; the commit
after them closes the sprint. The fixture, the sampling, the refinement jobs, the deposits, the service
and its world file were merged before them.

**No CI run covers this work yet, so nothing in it has run on ARM64, in Firefox, in WebKit or in
Safari.** The evidence below is from one x64 Linux machine on 2026-12-25: Bun 1.5.0 with typecheck,
lint, the numbers check, the build and all 1,080 tests in 71 files; `bun run demo:06`; and headless
Chromium 161.0.8219.4 with software rendering, driven through Playwright, in which the
sprint board of `bun run dev` passed every item of sprints 01 to 04 and 06 that has a check (30 pass, 2 to
read).

### Deliverables

| Artifact | Evidence |
|---|---|
| Slice snapshot fixture | `tests/fixtures/slice/snapshot.json` and `tunnels.json`. `tests/terrain/slice-fixture.test.ts` finds each thing the deliverable lists |
| Slice drainage fixture | `tests/fixtures/slice/drainage.json`. `tests/drainage/graph.test.ts` and `refinement.test.ts` |
| Surface and volume sampling | `src/core/terrain/surface/` and `volume/`. `tests/terrain/volume.test.ts`, `bounds.test.ts`, `digging.test.ts` and `edge-agreement.test.ts` |
| Tier handling | `src/core/terrain/tiers.ts`, with the cut-offs read from the profile. `tests/terrain/tiers.test.ts`; `tests/viewer/streaming.test.ts` moves them and finds the viewer's plan follows |
| Amplitude limits | `src/core/terrain/stages.ts`. `tests/terrain/stages.test.ts` |
| Shared deposit code | `src/core/deposits/`. `tests/deposits/caves.test.ts` |
| Drainage fixture support | `src/core/drainage/`. `tests/drainage/` |
| Service wiring | `src/service/http/`, `src/service/jobs/`. `tests/service/` |
| Fixed-LOD streaming | `src/viewer/streaming/`. `tests/viewer/streaming.test.ts`; the page checks `world`, `globe`, `slice-cut-offs`, `slice-caves` and `viewer-dig` |
| Save and reload | `src/service/persistence/`. `tests/persistence/restart.test.ts` |

### Acceptance

| Item | Evidence |
|---|---|
| The slice generates and draws locally with no sign-in, including patches on both sides of each tier cut-off | `tests/viewer/streaming.test.ts` streams it from a service without sign-in: 468 patches and 122 bricks, with levels 5 and 6, and 7 and 8, meeting along 24 edges each and every join closed. The page checks `world`, `globe`, `slice-cut-offs` and `slice-caves` hold the same on the page, and the screenshots were looked at |
| Every stage declares an amplitude limit and clamps to it; a missing declaration fails a test | `tests/terrain/stages.test.ts` |
| The cave and the flooded cavity come from the same deposit code | `tests/deposits/caves.test.ts` swaps their fill histories, and their contents swap; `tests/terrain/slice-fixture.test.ts` finds one kind of deposit |
| The reloaded tunnel is unchanged after a restart with cleared caches | `tests/persistence/restart.test.ts`; `bun run demo:06` digs all 72 digs of the edge tunnel and finds the hashes of all 607 products on screen, and the triangles made from them, the same after clearing the caches and after a restart |
| The fixture is small enough to regenerate in seconds | `tests/terrain/slice-fixture.test.ts` generates it from its files on one thread, held to 15 s; through a service with four workers the whole view took under 10 s |
| The fixture's `dev` parameters match the profiles table | `tests/terrain/slice-fixture.test.ts` reads the table in `docs/numbers.md`; `tests/drainage/refinement.test.ts` counts the samples of the jobs. The domain job is ~28,000 samples, as the table has it for `dev`, and ~27,000 for `release` |

### Carried forward

- **ARM64 and the CI browsers have not run on this work**, as for the sprints before it.
- **Bricks and ground are not stitched.** The rim of an opening is jagged, and small specks show beside it. Sprint 20.
- **Water is a tint of the walls it touches**, not a surface.
- **The level is fixed.** Everything around a place is asked for, seen or not: 56 MB unpacked for the default view. Sprint 11.
- **At level 8 the river shows as dashes**, because it is narrower than the distance between samples.
- **The tier cut-offs are provisional** until sprint 07 derives them.

## Numbers

- None estimated or confirmed here; the 3a rows are confirmed in sprint 07 against this slice.

## Out of scope

- Real tectonics, real drainage, real caves (sprints 13–19). The slice is hand-written on purpose: geometry faults must be found before breadth is built.
- Hosting, sign-in and limits (sprint 08).
