# partition

The QSC projection, the face quadtrees, stable IDs, neighbours, the brick lattice and geometry from
3D positions. The rules under test are in [docs/contracts/partition.md](../../docs/contracts/partition.md).

| File | What it holds |
|---|---|
| `qsc.test.ts` | Agreement with the definition integrated at 40 digits and with PROJ; the numerical check of research note 01 (areas, round trip, shared edge, side lengths, grid-line turn); face scaling and whole-sphere coverage |
| `quadtree.test.ts` | One owner per direction, levels that agree, low sides, the width of the ownership tolerance, parents and children |
| `edge-agreement.test.ts` | All 12 edges and 8 corners, from each adjoining face, at every level: the same bits, the same cell and the same ID, also after a round trip and a few ulps to either side |
| `neighbors.test.ts` | Every neighbour of every cell to level 4 against an adjacency found from shared corners alone; orientation; the missing diagonal |
| `ids.test.ts` | Both packed forms at every extreme, their widths and order, and the refusal of every other encoding |
| `bricks.test.ts` | Exact ownership, highest terrain and deepest cave, adjacency across cube edges and corners |
| `geometry.test.ts` | Normals, slopes and flow directions on shapes whose answer is known |
| `crease.test.ts` | A smooth analytic surface stays smooth across face diagonals and edges, with controls that do crease |
| `helpers.ts`, `surface.ts` | A fixed random sequence, ulp steps, the cube's edges and corners; the analytic test surface |
| `reference.ts` | Generated reference values. `reference.py` says where they come from and how to print them again |

Each tolerance is stated beside its use, with the measured value or the reason for it.
