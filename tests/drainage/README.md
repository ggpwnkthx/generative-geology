# drainage

The drainage graph, domains, sub-basins and their refinement, on the hand-written slice since sprint 06. Coarse
drainage and river levels arrive in sprints 14, 16 and 17.

| File | What it holds |
|---|---|
| `graph.test.ts` | The slice's graph, the refusal of contradictory ones, and domain, sub-basin and network IDs |
| `lattice.test.ts` | Samples past cube edges, the reach and continuity of interpolation, routing and splitting on a small grid |
| `refinement.test.ts` | Both jobs at the `dev` sizes: downhill drainage, the river from source to sea, agreement across borders, purity |
