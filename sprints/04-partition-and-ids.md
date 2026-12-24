# Sprint 04 — Partition, IDs and coordinate contract

**Milestone:** 2 · **Depends on:** 02 · **Unblocks:** 05, 06 · **Status:** not started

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

## Numbers

- None estimated or confirmed here. This sprint produces the candidate values for planet radius, formation cell level, render patch size and finest level, brick size and voxel size, which sprint 07 confirms on the slice.

## Out of scope

- Simulation timing (sprint 05).
- Freezing: the contract draft is deliberately still changeable until sprint 10.
