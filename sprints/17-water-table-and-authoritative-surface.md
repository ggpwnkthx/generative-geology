# Sprint 17 — Water table, coast and seabed, local detail and the authoritative surface

**Milestone:** 7 · **Depends on:** 16 · **Unblocks:** 18, 20

## Goal

Refined terrain reaches the shoreline and the seabed without a seam, local detail cannot dam a river, and one authoritative surface — independent of camera and level — serves collision, digging and saves.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Water table | `src/core/drainage/water-table.ts` | Derived from the refined rivers, sea level and ground surface; never rises above dry ground |
| Coastal continuation | `src/core/drainage/coastal.ts` | Refinement continues across the shoreline to the seaward edge of the coastal domain; no rivers are carved below sea level |
| Open seabed | `src/core/terrain/seabed.ts` | Global elevation plus band-limited 3D noise at every scale from ~32 km to ~1 m; stretched along the direction of the nearby spreading ridge; weakened on older crust; declares an amplitude limit; starts no refinement jobs |
| Coastal blend | `src/core/terrain/seabed.ts` | Blends refined coast into open seabed across the outer part of the coastal domain, so no step shows at its seaward edge |
| Local detail | `src/core/terrain/detail.ts` | Band-limited 3D noise at ~1 m, about seven doublings finer than regional; clamped near channels so it cannot reverse the refined river profile; declares and clamps its amplitude limit |
| Authoritative surface | `src/core/terrain/surface/` | `sampleSurfaceBatch` uses all detail bands and is independent of camera and LOD; collision, digging and saves use only it, plus the volume function where caves or digging open the ground |
| Render LOD sampling | `src/core/terrain/surface/` | `sampleSurfaceLod(points, level, …)` drops bands by level to avoid aliasing; the level fixes the tiers and bands used |
| Tests | `tests/drainage/water-table.test.ts`, `tests/drainage/seams.test.ts`, `tests/terrain/authoritative.test.ts` | See acceptance |

## Acceptance

- No seam shows at the shoreline or where coastal domains meet open seabed *(BUILD_PLAN 7)*.
- The water table never rises above dry ground *(BUILD_PLAN 7)*.
- Collision height is identical at every camera distance *(BUILD_PLAN 7)*.
- Refinement latency is within budget for each job and for the whole view, however many domains and sub-basins it needs *(BUILD_PLAN 7)*.
- A render LOD never contradicts the authoritative surface by more than the declared amplitude limit of the bands it dropped.
- If the open seabed still reads differently from the refined coast, the recorded fallback is a wider blend strip.

## Numbers

- Confirms: drainage refinement p95 per domain and per sub-basin; new view with nothing cached (coarse p95 ≤ 1 s, fully refined p95 ≤ 5 s).

## Out of scope

- Deposits and caves (sprints 18 and 19).
- Bricks and heightfield handoff (sprint 20).
- Detailed ocean-floor landforms, which are deferred beyond the prototype.
