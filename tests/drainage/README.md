# drainage

The drainage graph, domains, sub-basins and their refinement, on the hand-written slice since sprint 06. Coarse
drainage and river levels arrive in sprints 14, 16 and 17.

| File | What it holds |
|---|---|
| `graph.test.ts` | The slice's graph, the refusal of contradictory ones, and domain, sub-basin and network IDs |
| `lattice.test.ts` | Samples past cube edges, the reach and continuity of interpolation, routing and splitting on a small grid |
| `refinement.test.ts` | Both jobs at the `dev` sizes: downhill drainage, the river from source to sea, purity |
| `domain-join.test.ts` | The two domains and their sub-basins join: the same bits in any order, and no ridge along the join |
| `seams.test.ts` | No seam at the shoreline, the seaward edge, the domains' divide and the cube edge, and no gap across a tier cut-off |
| `borders.ts` | How a ridge and a seam are measured, and how one is put there to show that the measure finds it |

A **ridge** is measured in what the refinement jobs add to the ground: how far a join stands above the ground beside
it, on average over its length, at distances from 140 m to 6.8 km. The ground itself does stand 5 to 10 m higher at
the border of two sub-basins, because the border follows a water divide that was there before any job ran. A **seam** is a
bend: how sharply the ground bends on a border, over how sharply it bends beside it.
