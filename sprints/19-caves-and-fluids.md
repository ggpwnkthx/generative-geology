# Sprint 19 — Caves, fluids and cave-level substeps

**Milestone:** 8 · **Depends on:** 14, 17, 18 · **Unblocks:** 20 · **Status:** not started

## Goal

Solution caves, flooded cavities, lakes, lava tubes and collapse features are generated from river-level histories and the water table, and the research note's scenarios pass — with an expert review on record before anything is called realistic.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Substeps | `src/core/deposits/substeps.ts` | Between two 2-million-year steps, divides the change in river level into seeded pauses and drops that match the stored values at both ends; up to 4 per step; one schedule per river basin, seeded from the basin's final domainId and the step, so every domain and sub-basin ending at the same outlet moves through the same fraction at the same time; elevation and uplift both follow that fraction |
| Cave levels | `src/core/deposits/cave-levels.ts` | Long pauses at one level become passage levels; levels above today's ground are dropped because the rock that held them has eroded away |
| Cavity networks | `src/core/deposits/networks.ts` | Grown along fractures and bedding from recharge points toward a spring at the river, where a level crosses soluble rock; natural networks stay inside one sub-basin; IDs (domainId, subBasin, eventId, index). Start with one solution cave and one lava tube before adding variety: if networks look random or disconnected, the fallback is fewer hand-designed patterns varied by seed |
| Water-table comparison | `src/core/deposits/fill.ts` | Above the table is air, below is water, crossing gives a lake or stream; no cavity is filled and drained at once |
| Collapse | `src/core/deposits/collapse.ts` | A roof too thin for its span becomes a collapse feature (sinkhole) |
| Lava tubes | `src/core/deposits/lava-tubes.ts` | A crust hardens over flowing lava; drained when supply stops, otherwise a solid basalt body; both variants generated |
| Pore fluid | `src/core/deposits/` | Draining pore fluid changes saturation and leaves the rock in place; only the cavity storage type can become a cave |
| Natural bricks | `src/core/terrain/volume/` | Generated where cavities are near the viewer or open at the surface; the heightfield is clipped at entrances |
| Scenario tests | `tests/deposits/caves.test.ts` | See acceptance |
| Expert review | `docs/reviews/geology-review-2.md` | A second geological expert review covers caves, fluids, deposits and collapse, and reads the first review's findings; no claim of validated geology without both on record |

Taken over as a known limit: a network that a younger fault has cut in two still counts as one space (`src/core/terrain/volume/connected.ts`, pinned as provisional by `tests/deposits/faulted.test.ts`): decide here what its parts are called.

Also taken over: the levels in a fill history ignore faults younger than the deposit (fault 7 in `docs/reviews/freeze-readiness-3a.md`). Hardened minerals move with the rock; decide here what the level of a fluid does.

## Acceptance

- The scenarios in research note 02 pass, including seam crossings: several cave levels within one step, a multi-level solution cave with its lowest level flooded, a tunnel joining a flooded cavity to a dry cave, a drained and an undrained lava tube, a porous aquifer that drains without forming a cave, a cavity later filled by minerals, a coast with open seabed beyond it *(BUILD_PLAN 8)*.
- Substeps match the stored river levels at both ends of each step, and move every domain in a river basin by the same fraction at the same time *(BUILD_PLAN 8)*.
- Where rock has risen, older cave levels stand dry above the river *(BUILD_PLAN 8)*.
- Lowering the water table in a test turns a flooded cavity into a cave of exactly the same shape *(BUILD_PLAN 8)*.
- No cavity is filled and drained at once *(BUILD_PLAN 8)*.
- Roofs too thin for their span become collapse features *(BUILD_PLAN 8)*.
- Expert review is recorded before any claim of validated geology *(BUILD_PLAN 8)*. The first review, of the global model and river-level histories, was held in sprint 14; this is the second.

## Numbers

- Confirms: `Cave-level substeps`.
- Re-checks: `Smallest cave passage`, with real cavity networks rather than the slice's hand-written ones.

## Out of scope

- Caves of other origins (sea caves, wind, rockfall, open fractures), which are deferred beyond the prototype.
- Flowing-water simulation and rerouting rivers after digging.
- Digging into cavities and fluid-body merging (sprint 20).
