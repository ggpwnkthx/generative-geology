# Sprint 04 — Partition, IDs and coordinate contract

**Milestone:** 2 · **Depends on:** 02 · **Unblocks:** 05, 06 · **Status:** complete, closed 2026-12-25

## Goal

The sphere is partitioned into equal-area cells, six quadtrees and a planet-fixed brick lattice, with stable identifiers and neighbour rules that every later stage can rely on.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| QSC projection | `src/core/partition/qsc.ts` | Forward and inverse agree with the verified reference in `research/01-spherical-partitioning.md`, including the numerical check reproduced as a test |
| Six face quadtrees | `src/core/partition/quadtree.ts` | Canonical face and edge/corner ownership; every point on the sphere belongs to exactly one cell; ownership is decided by one canonical computation from the 3D position with a documented tie-break, never by which face a query arrived from, so both sides of a shared edge agree bit for bit |
| Surface IDs | `src/core/partition/ids.ts` | `(face, level, x, y)` with packed string and BigInt encodings; no two encodings of the same cell |
| Face-neighbour tables | `src/core/partition/neighbors.ts` | Orientation tables for all six faces, including diagonals; a cell's neighbours are found in every direction across face edges |
| Brick lattice | `src/core/partition/bricks.ts` | Planet-fixed Cartesian lattice, signed `(level, i, j, k)` IDs; one level in the prototype — 16 m bricks of 32³ voxels at 0.5 m, no coarser bricks — with the level field reserved and fixed at 0 so a later hierarchy is a new generatorVersion rather than a change of ID width |
| 3D-derived geometry | `src/core/partition/geometry.ts` | Slopes, normals and flow directions computed from 3D positions, never from raw face-coordinate derivatives |
| Partition tests | `tests/partition/` | Round-trip, cell-area equality within a stated tolerance, edge and corner ownership uniqueness, neighbour tables, brick adjacency across cube-face edges, and brick ID packing at the extreme coordinates — highest terrain and deepest cave — within the documented bit width |
| Crease test | `tests/partition/crease.test.ts` | A smooth analytic test surface shows no shading or slope crease across face diagonals or face edges |
| Edge-agreement test | `tests/partition/edge-agreement.test.ts` | A point on a shared edge or corner, projected from each adjoining face, lands in the same cell with the same ID |
| Viewer debug modes | `src/viewer/debug/partition.ts` | Draws faces, IDs, neighbours, face diagonals and the brick lattice |
| Contract draft | `docs/contracts/partition.md` | Projection, ID, ownership and tie-break rules, and the brick lattice's single level, written down for freezing in sprint 10 |

## Acceptance

- Round-trip, cell-area, edge/corner ownership and neighbour tests pass *(BUILD_PLAN 2)*.
- The smooth test surface shows no shading or slope crease across face diagonals or edges *(BUILD_PLAN 2)*.
- Brick IDs survive packing and unpacking at the sizes the plan needs, at the extreme coordinates, and no ID needs more than the documented bit width.
- A point on a shared edge or corner gets the same cell ID from every adjoining face.
- Nothing in this sprint reads a clock, an environment variable or a core count.

## Completion record

Closed on 2026-12-25. The partition is `d8767f8` to `6c2ac76`; the viewer half, the page checks and
the demo are `39bbd38` to `fc0aa0e`; the commit after them closes the sprint.

**No CI run covers this work yet, so nothing in it has run on ARM64, in Firefox, in WebKit or in
Safari.** The evidence below is from one x64 Linux machine on 2026-12-25: Bun 1.5.0 with typecheck,
lint, the numbers check, the build and all 634 tests in 38 files; Node 24.24.0 for the cross-runtime
rows; and headless Chromium 161.0.8219.4 with software rendering, driven through Playwright, in which
the sprint board of `bun run dev` passed every item of sprints 01 to 04 that has a check. The first
CI run on these commits settles the rest: the `partition-vectors` row is in the harness, so a leg
that disagrees fails the comparison.

### Deliverables

| Artifact | Evidence |
|---|---|
| QSC projection | `src/core/partition/qsc.ts`. `tests/partition/qsc.test.ts` holds it to the definition integrated at 40 digits (2.2e-16) and to PROJ 9.8.1 on all six faces (1.0e-15), and reproduces every row of the numerical check in research note 01 |
| Six face quadtrees | `src/core/partition/quadtree.ts`: `cellAt` decides ownership from the 3D direction alone, with a tie-break and a tolerance of 2^-44 in face coordinates. `tests/partition/quadtree.test.ts` and `edge-agreement.test.ts` |
| Surface IDs | `src/core/partition/ids.ts`: 64-bit BigInt and `p` with 16 hexadecimal digits; the decoders refuse everything the encoders cannot write. `tests/partition/ids.test.ts` |
| Face-neighbour tables | `src/core/partition/neighbors.ts`: eight directions, the crossing table, quarter turns, and an explicit `missing` at cube corners. `tests/partition/neighbors.test.ts` compares every neighbour to level 4 with an adjacency found from shared corners alone |
| Brick lattice | `src/core/partition/bricks.ts` and `ids.ts`: 16 m bricks, one level, 60-bit IDs. `tests/partition/bricks.test.ts` |
| 3D-derived geometry | `src/core/partition/geometry.ts` takes positions and no face coordinates. `tests/partition/geometry.test.ts` |
| Partition tests | `tests/partition/`; its README says what each file holds |
| Crease test | `tests/partition/crease.test.ts`, with controls that do crease |
| Edge-agreement test | `tests/partition/edge-agreement.test.ts`: 12 edges and 8 corners, from each adjoining face, at all 29 levels |
| Viewer debug modes | `src/viewer/debug/partition.ts`: faces, IDs, neighbours, face diagonals and, as an eighth mode, the brick lattice. `src/viewer/src/globe.ts` places patches with the core's projection. `tests/viewer/partition.test.ts` holds every line and vertex to the cell, face or brick it is drawn for; the modes were also looked at in Chromium |
| Contract draft | `docs/contracts/partition.md` |

### Acceptance

| Item | Evidence |
|---|---|
| Round-trip, cell-area, edge/corner ownership and neighbour tests pass | `tests/partition/qsc.test.ts` (3.8 nm on the ground; level 5 areas equal to 1.1e-8, 1e-7 allowed), `quadtree.test.ts`, `edge-agreement.test.ts` and `neighbors.test.ts`; `bun run demo:04`; the page checks `partition-round-trip`, `partition-areas`, `partition-neighbors` and `globe`; the `partition-vectors` row agrees between Bun, Node and Chromium on x64 |
| The smooth test surface shows no shading or slope crease across face diagonals or edges | `tests/partition/crease.test.ts`: normals, slopes and flow directions within 1e-9 of the exact surface on and beside every diagonal and edge, where face-coordinate derivatives jump by more than 1e-4; the page check `partition-creases`. This is measured on the surface's normals, not on a rendered picture |
| Brick IDs survive packing and unpacking at the sizes the plan needs, at the extreme coordinates, and no ID needs more than the documented bit width | `tests/partition/bricks.test.ts` and `ids.test.ts`: from -110 km to +90 km and at the ends of the lattice, in 60 bits; the page check `brick-ids` |
| A point on a shared edge or corner gets the same cell ID from every adjoining face | `tests/partition/edge-agreement.test.ts`; the page check `partition-shared-points` |
| Nothing in this sprint reads a clock, an environment variable or a core count | The lint rule and `tests/contracts/core-platform.test.ts` over `src/core`; `tests/viewer/partition.test.ts` holds the drawing code to the same rule |

### Carried forward

- **ARM64 and the CI browsers have not run on this work.** The definition of done asks for typecheck, lint, build and tests on both architectures; that half is open until CI has run.
- **The products are still placeholders.** The globe puts each patch in its real cell, but the service serves face 0 to level 2 with heights that ignore where the patch is, and `src/service/edits/dependencies.ts` still uses its own 4 × 4 × 3 brick region. Sprint 06 replaces both. Comments in `src/service` that name sprint 04 for it are out of date.
- **The plan states no highest terrain or deepest cave.** The tests use +90 km and -110 km.
- **The debug modes draw level 2 only**, the level of the patches on screen, and one magnified piece of the brick lattice.
- **The named camera paths are unchanged.** They are written in scene axes and have not been fitted to the partition.
- **The contract is a draft** until sprint 10; `docs/contracts/partition.md` lists what is open.

## Numbers

- None estimated or confirmed here. This sprint produces the candidate values for planet radius, formation cell level, render patch size and finest level, brick size and voxel size, which sprint 07 confirms on the slice.

## Out of scope

- Simulation timing (sprint 05).
- Freezing: the contract draft is deliberately still changeable until sprint 10.
