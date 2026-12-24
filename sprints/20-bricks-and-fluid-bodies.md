# Sprint 20 — Bricks, heightfield handoff and fluid bodies

**Milestone:** 9 · **Depends on:** 17, 19 · **Unblocks:** 21, 22 · **Status:** not started

## Goal

Digging works on real ground: bricks take over from the heightfield around excavations and caves without cracks, and opening or joining cavities produces one fluid body with one resting level.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Brick generation | `src/core/terrain/volume/` | Undisturbed solid ground stays a heightfield; bricks appear around excavations and caves, sampled from the authoritative surface and volume |
| Heightfield clipping | `src/core/terrain/surface/`, `src/core/terrain/meshing/` | The heightfield is clipped where bricks take over, and the opening is stitched; no crack at patch, brick or face edges |
| Halo rebuilds | `src/core/terrain/edits/` | Neighbouring bricks are rebuilt with halos; an operation spanning several bricks is tracked as one unit |
| Fluid bodies | `src/core/terrain/edits/fluid.ts` | Digging that opens a cavity holding fluid, or joins cavities, treats all connected space — natural and dug — as one body with one resting level; if any part connects to the water table, that is the level; otherwise the body keeps its volume but never stands higher than its lowest opening to the surface; no flow is simulated |
| Fluid body storage | `src/core/terrain/edits/` | The body is stored once for the whole body, under the revision of the edit that created it, listing its cavity networks and dug bricks; a later edit may extend it or replace several bodies with one; every brick it touches is refreshed |
| Edit application | `src/service/edits/apply.ts` | Checks size, position, reach (at most 8 bricks per operation; a larger reach is split into several edits), schemaVersion and predecessor; takes the next sequence number from the world head; applies the edit; returns outcome, new revision, index changes, and the rebuilt meshes and collision data within the rebuilt-products radius around the player |
| Quantized application | `src/core/terrain/edits/` | Density and material are quantized after every operation by the rule frozen in sprint 10, so a checkpointed brick and a fully replayed one are identical by construction |
| Product revision | `src/service/edits/revisions.ts` | The product revision is the newest edit revision among the edited bricks, cavity networks and fluid bodies a product reads, including its halo; a product that reads none is unedited and has no product revision. This replaces the in-memory revisions v0 store from sprint 03 without changing the key algebra |
| Tests | `tests/service/digging.test.ts`, `tests/deposits/fluid-bodies.test.ts` | See acceptance |

## Acceptance

- Digging across patch, brick and face edges is crack-free, including at tunnel mouths and cave entrances; if cracks appear, the recorded fallback is to convert a wider ring of ground to bricks.
- Joining a flooded cavity to a dry cave gives both one fluid level.
- Draining a sealed cavity by tunnel leaves a persistent cave.
- A dig leaves distant edited products cached: only products that read the changed bricks or fluid levels get new keys.
- Collision, digging and saves use only the authoritative surface plus the volume function — never a render LOD.

## Numbers

- None estimated or confirmed here. This sprint applies the brick and voxel sizes confirmed in sprint 07 and the rebuilt-products radius estimated in sprint 09; the radius and the maximum edit reach are confirmed in sprint 22.

## Out of scope

- Durability: transactions, world head, retry records, compaction, browser queue, export and import (sprint 21).
- Multiplayer conflict checking, which would need conflicts checked per brick and cavity network instead of per world.
