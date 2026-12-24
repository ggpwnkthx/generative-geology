# Sprint 11 — Demand-driven selection on the client

**Milestone:** 4 · **Depends on:** 10 · **Unblocks:** 12 · **Status:** not started

## Goal

The client decides for itself what to request: it traverses from six roots, asks only for what the view needs, shows parent terrain meanwhile, and tracks which products edits have touched.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Patch bounds | `src/core/terrain/bounds.ts` | `heightBounds` for a cell is available before the cell is generated, is always the same for that cell, and comes from the tiers the patch itself uses plus the declared amplitude limit of every finer stage |
| Amplitude limits | `src/core/terrain/stages.ts` | Declared and clamped in sprint 06 and used to derive the tier cut-offs in sprint 07; this sprint consumes them and keeps the test that fails when a declaration is missing |
| Traversal | `src/client/selection/traverse.ts` | From six roots using conservative patch bounds, frustum and horizon tests, and screen-space error; chooses the patch level from visible error |
| Tier selection | `src/client/selection/tiers.ts` | The level alone fixes the tiers through the cut-offs derived in sprint 07; the camera is not consulted again |
| Parent fallback | `src/client/selection/fallback.ts` | Children are requested while the parent is drawn; invented detail is never substituted for a refinement that is not ready |
| LOD stability | `src/client/selection/hysteresis.ts` | LOD hysteresis and neighbour LOD restriction; patches arrive with ready-made edge variants and the client only selects one |
| Child bounds | `src/protocol/` | Each patch carries the bounds of its children, which the client needs for culling |
| Demand sources | `src/client/selection/demand.ts` | Demand comes from camera, physics, edits, shadows and explicit prefetch; visibility alone is insufficient; obsolete requests are suppressed |
| Client cache | `src/client/cache/` | Bounded cache of validated products that evicts and regenerates identically; private browser caching only for private worlds |
| Edited-product index | `src/client/cache/edit-index.ts` | Loaded for the client's area before products outside it are used; updated from edit responses and the event stream; widens culling bounds around the bricks it lists; served by the revisions v0 index from sprint 03 |
| Stale index handling | `src/client/requests/` | When the service answers with a product revision instead of a product, the client asks again; a stale index costs a round trip and never shows wrong terrain |

## Acceptance

- Fast flyovers, horizon, near plane, face seams and camera-in-terrain traces show no missing terrain at the reference connection *(BUILD_PLAN 4)*.
- Randomized tests find no sample outside its bounds *(BUILD_PLAN 4)*.
- A stale edited-product index never shows wrong terrain *(BUILD_PLAN 4)*.
- Removing a stage's amplitude declaration fails a test, so the bounds cannot silently loosen.
- No client code path generates a product; the import-graph test from sprint 10 still passes.

## Numbers

- None estimated or confirmed here; the frame-time and patch-latency rows are estimated in sprints 07 and 09 and confirmed in sprint 12.

## Out of scope

- Service-side scheduling, priority, cancellation and rate limits (sprint 12).
- Prefetch tuning and network-fault behaviour (sprint 12).
- Client generation (sprint 24).
