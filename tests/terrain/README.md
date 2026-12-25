# terrain

The surface, since sprint 06 on the hand-written slice. The water table, bricks and their joins arrive in sprints
17 and 20.

| File | What it holds |
|---|---|
| `slice-fixture.test.ts` | The slice contains what it says it does: plates, fault, split vein, caves, tunnels |
| `stages.test.ts` | Every detail stage declares an amplitude limit and is held to it |
| `tiers.test.ts` | A patch's level alone fixes its tiers, through cut-offs read from the profile |
| `bounds.test.ts` | Height bounds hold on random samples and need no generation |
| `edge-agreement.test.ts` | Shared edges bit for bit, closing the gap between two levels, no seams |
