# terrain

The surface and the volume, since sprint 06 on the hand-written slice. A derived water table and the joins between
bricks and the ground arrive in sprints 17 and 20.

| File | What it holds |
|---|---|
| `slice-fixture.test.ts` | The slice contains what it says it does: plates, fault, split vein, caves, tunnels; its networks lie in the domains and sub-basins their IDs name |
| `stages.test.ts` | Every detail stage declares an amplitude limit and is held to it |
| `tiers.test.ts` | A patch's level alone fixes its tiers, through cut-offs read from the profile |
| `tier-cutoffs.test.ts` | The `dev` cut-offs are the ones the amplitude limits and the visible-error budget give, in the profile and in `docs/numbers.md` |
| `bounds.test.ts` | Height bounds hold on random samples and need no generation |
| `edge-agreement.test.ts` | Patches of one level share their edges bit for bit. Two levels, and seams, are in `../drainage/seams.test.ts` |
| `volume.test.ts` | The volume meets the surface at the ground; bricks are its samples; neighbours agree on shared voxels |
| `digging.test.ts` | Changed bricks against voxels that change, reach, the tunnel across the cube edge, fluid bodies and levels |
