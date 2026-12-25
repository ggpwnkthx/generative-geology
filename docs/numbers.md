# Numbers

The only hand-edited copy of the numbers table. The tables in [BUILD_PLAN.md](../BUILD_PLAN.md) and [sprints/README.md](../sprints/README.md) — the numbers table and the derived-constraints table, each between its own markers — are generated from this file by `tools/numbers/sync.ts`, and CI fails when a generated copy is stale. Edit here, then regenerate. The profiles table and the source notes below are hand-edited here only and are not generated anywhere.

A number may change; leaving one undefined may not. Every confirmed or revised row records its measured value, the reason, and the trace or test it came from.

## Columns

| Column | Meaning |
|---|---|
| Quantity | What is being measured |
| Provisional value | The starting point to test, not a result |
| Estimated in | The sprint that takes a first measurement, which may still force a change |
| Confirmed in | The sprint that confirms or replaces the value on the reference setup |
| Measured value | Filled in when confirmed; empty until then |
| Reason | Why the value changed, when it did |
| Source | The trace, test or decision record the measurement came from |

## Table

| Quantity | Provisional value | Estimated in | Confirmed in | Measured value | Reason | Source |
|---|---|---|---|---|---|---|
| Planet radius | 6,371 km | — | 07 | 6,371 km. At level 17 patches are 57 to 87 m wide (70 m by area) and quads 0.89 to 1.36 m (1.1 m). Doubles at the surface are 0.9 nm apart, float32 vertices are within 0.5 mm, and bricks use 398,188 of the 524,287 indices of an axis | Kept: it is the Earth's, and everything counted from it fits. The upper limit is the brick ID, at 8,388 km | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `sizes`; [partition contract](contracts/partition.md) |
| History | 250 million years in 125 steps of 2 million years | 05 | 14 | | Estimate: a step costs 0.6 s on x64 and 0.7 s on ARM64 at 500,000 samples and does not grow with time, so a shorter history is not needed | [Decision 0002](decisions/0002-planet-size.md) |
| Cave-level substeps | Up to 4 pauses within each 2-million-year step | — | 19 | | | |
| Global samples | 500,000 (~32 km spacing); 250,000 (~45 km) only if the ARM64 timing or the real simulation misses the world-creation limit; `dev` profile at 60,000 | 05 | 14 | | Estimate: the sprint 05 workload at 500,000 samples meets every limit on x64 and ARM64 | [Decision 0002](decisions/0002-planet-size.md) |
| Drainage domain | ~32 global samples (~32,000 km²), refined at ~1.1 km: ~27,000 samples | — | 07 | On the `dev` slice: two domains of 16 global samples, 133,000 and 135,000 km², refined at 2.25 km: 26,217 and 26,616 samples, 28,516 and 28,913 with the halo. Whole jobs: see Drainage refinement | Kept: the job has the planned size and takes less than half its limit. **Only the job is confirmed.** A `release` domain, ~32 samples and ~32,000 km² at ~1.1 km, has not been made: there is no `release` graph before sprint 14 | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `sizes`; `tests/drainage/refinement.test.ts` |
| Sub-basin | ~1,000 km², refined at ~140 m: ~52,000 samples | — | 07 | On the `dev` slice: 130 and 133 to a domain, median 1,070 km² (476 to 1,145), at 141 m: median 54,000 samples (24,000 to 57,900) | Kept: the largest job is 11% over the planned size and takes less than half its limit. Area and spacing are the same in `release` | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `sizes`; `tests/drainage/refinement.test.ts` |
| Coastal domains | Seabed out to ~200 m depth, at least 1 and at most 2 global samples beyond the shore | 07 | 14 |  | Estimate, on the coast of the `dev` slice: the domain ends 1.15 global samples beyond the shore (1.04 to 1.37 on 13 meridians), inside the range. The seabed passes 200 m after 0.39 of a sample, so there the minimum of one sample decides, not the depth. The samples it groups are 110 to 140 m deep, but the edge lies between them and the deep sea beyond, over 810 to 1,146 m of water. No step shows there: the steepest slope across it is 0.02 | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `stages` |
| Tier cut-offs | Domain from patch level 6, sub-basin from level 8 at `release`; the levels are profile parameters derived from each profile's declared amplitude limits | — | 07 (`dev`), 14 (`release`) | `dev`: domain from level 6, sub-basin from level 8, derived. `release` is not derived yet | The provisional levels stand. Leaving a tier out may show as at most 1 pixel where its level is drawn nearest, with quads 8 pixels wide: the declared limits come to 0.97 pixels at level 5 and 1.95 at level 6 without the domain tier and finer (548 m), and to 0.70 at level 7 and 1.39 at level 8 without the sub-basin tier (98 m). See [Tier cut-offs on the slice](#tier-cut-offs-on-the-slice) | `deriveTierCutOffs` in `src/core/terrain/cut-offs.ts`; `tests/terrain/tier-cutoffs.test.ts`; [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `stages` and `levels` |
| Formation cell | QSC level 7 (~72 km) in the event's crust frame | — | 07, re-checked in 15 | Level 7 cells are 72 km wide by area, 58 to 89 km by side. The ground of a sub-basin came from 1 to 4 of them (median 2), that of a `dev` domain from 33 and 34. The 76 km vein crosses 3 and has one ID on both sides of the rift, 2,369 km from where it formed | Kept: few cells to search for a sub-basin, and an ID that survives motion and rifting. What generating a cell's features costs is not measured; sprint 15 has the first | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `sizes`; `tests/terrain/slice-fixture.test.ts`; `tests/geology/slice.test.ts` |
| Render patch | 64 × 64 quads; finest level 17 (~70 m patch, ~1.1 m quads) | — | 07 | 64 × 64 quads. A level 17 patch takes 20.9 ms to generate, p95 23.0 (4 to 15 ms at coarser levels), with its refinements ready; it is 40 kB, 32 kB packed, and its mesh takes 0.5 ms, p95 0.7. At level 17 the drawn ground is within 19 mm of the authoritative surface (p95 9 mm) | Kept: a patch is a small job and a small mesh, and the finest level needs none finer. Other quad counts were not tried | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `products`, `frames` and `levels` |
| Excavation brick | 32³ voxels at 0.5 m (16 m per side); one lattice level | — | 07 | 32³ voxels at 0.5 m. A brick takes 23.2 ms to generate, p95 60.1, with its refinements ready; it is 328 kB, 4.3 kB packed (p95 19.4), and its mesh takes 1.3 ms, p95 3.5. A dig of 2 m radius is answered with 27 to 50 products in 0.16 to 0.45 MB | Kept: the slice's caves and both tunnels hold together in it, and a dig rebuilds tens of products, not hundreds. Other sizes were not tried | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `products`, `service` and `frames`; `tests/terrain/volume.test.ts` |
| Smallest cave passage | 2 m wide (4 voxels); smaller voids are recorded as rock porosity | — | 07, re-checked in 19 | A 2 m passage is at least 2.8 voxels clear across at its tightest (median 3.5) and open from end to end, in six passages of two cavities. The slice's own narrowest is 5 m, and 9.5 voxels clear | Kept. Voxels take up to 0.7 m off the width whatever it is: a 1.5 m passage is left with 1.7 voxels and a 1 m one with 1.1, though both stay open | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `caves` |
| Runtimes tested | Bun on x64 and ARM64; current desktop Chrome, Firefox and Safari | 01 | 02 | Bun 1.5.0 and Node 24.22.3 on x64 and ARM64; Chromium 161.0.8219.4, Firefox 162.0.1 and WebKit 27.2 (Playwright 1.66.1 builds) on x64; Safari 27.2 on macOS 15 (Intel) through `safaridriver` | Chromium stands in for desktop Chrome, and Playwright's WebKit is an additional engine rather than a stand-in for Safari; real Safari has run twice, so the row is confirmed as written | The kernel rows agree on all eight legs in [CI run 51489740591](https://github.com/ggpwnkthx/generative-geology/actions/runs/51489740591), compared row by row by `tests/cross-runtime/compare.ts`; the `encoding-vectors` row added in sprint 03 agrees on the same eight legs in [CI run 51617510020](https://github.com/ggpwnkthx/generative-geology/actions/runs/51617510020) |
| Reference connection | 50 ms round trip, 50 Mbit/s; also tested with 1% packet loss and with UDP blocked | — | 09 | | | |
| Frame time | p99 ≤ 16.7 ms and no frame over 50 ms, with ≤ 4 ms of main-thread streaming work | 07 (slice), 09 (hosted) | 12 |  | Estimate of the processor's half only; **the graphics card's half is open**, because no real one was there to measure. In headless Chromium at the fixed view of 468 patches and 122 bricks, the main thread works 5.1 ms a frame while the camera turns (p95 5.6, highest 5.8). While that view loads it is 10.0 ms (p95 28.1, highest 36.9), and while digging 6.4 ms (p95 60.7, highest 110). So streaming misses its 4 ms, and digging the 50 ms, before anything is drawn: the viewer allows itself at least 8 ms of mesh building a frame, and the client hashes all products of a dig's answer in one go, at about 1.7 ms a brick, which is probably the longest part (not traced) | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `frames` |
| Patch request to drawable | p95 ≤ 200 ms generated, ≤ 120 ms from service cache, ≤ 20 ms from client memory; measured with regional data ready — a first visit to a sub-basin needs its refinement job first, and parent terrain is shown meanwhile | 09 | 12 | | | |
| Drainage refinement | p95 ≤ 500 ms per domain and ≤ 500 ms per sub-basin; a first visit may need both; parent terrain shown meanwhile | 05 (inner loops), 07 (slice), 16 (job) | 17 |  | Estimate of the whole jobs on the `dev` slice, whose jobs have the `release` sizes, on x64 with 16 logical CPUs: a domain takes 198 ms (p95 210) and a sub-basin 159 ms (p95 211), and with 8 jobs at once 261 ms (p95 274) and 204 ms (p95 263). The first job of a new process is the slowest, up to 247 ms, and 411 ms with 8 at once. Sprint 05 had estimated the inner loops alone: one pass has a median of 31 ms per domain and 55 ms per sub-basin (highest p95 32 and 58 ms); each further erosion and routing pass adds 4 and 8 ms. On ARM64 one pass takes 39 and 73 ms, and with 8 jobs on 4 CPUs the highest p95 is 292 ms. **With 8 jobs on 2 x64 cores it is 806 ms**, so no more jobs may run at once than the host has cores | [sprint-07-slice-x64.json](measurements/sprint-07-slice-x64.json), from `tests/measure/slice.ts`, `refinement`; [Decision 0002](decisions/0002-planet-size.md) |
| New view, nothing cached | Complete coarse view p95 ≤ 1 s; everything in view fully refined p95 ≤ 5 s, however many domains and sub-basins it needs; surroundings follow in the background | 12 | 17 | | | |
| Edit to updated mesh | p95 ≤ 200 ms including the round trip when playing near the home region; ≤ 500 ms when 200 ms away from it, with the rebuilt products returned in the edit response | 09 | 22, and a real distant region in 26 | | | |
| Maximum edit reach | At most 8 bricks (a 32 m cube) per operation; a larger reach is split into several edits | 09 | 22 | | | |
| Rebuilt-products radius | 48 m around the player: the 32 m maximum reach plus one 16 m brick of halo | 09 | 22 | | | |
| Continuous digging | About 100 ms of digging per edit; at most 8 edits awaiting an answer | 09 | 22 | | | |
| Edit retry window | 30 days | — | 21 | | | |
| Tombstone purge age | 60 days (the 30-day retry window plus 30 days), then purged by a scheduled job; until then the world counts against the cap | — | 21 | | | |
| Idle timeouts | Service 180 s, proxy to service 60 s; event stream exempt, with a keep-alive message every 20 s | — | 09 | | | |
| Per-user caps | 8 refinement jobs at once, 1 world creation at a time, 5 worlds | 09 | 23 | | | |
| Per-user egress budget | 2 GB per hour sustained, bursts to 9 GB; the first knob the cost ceiling turns, ahead of the refinement cap | 09 | 23 | | | |
| Cost per active user-hour, marginal | Target ≤ $0.10; ceiling $0.20, measured as a rolling weekly p95 over sessions in which the service generated or transferred something | 09 | 23 | | | |
| Cost per user-hour at the caps | ≤ $0.75; a breach means the caps are wrong, not that the estimate was | 09 | 23 | | | |
| Cost per idle-connected hour | ≤ $0.02 marginal | 09 | 23 | | | |
| Cost per world creation | ≤ $0.10 per world, all-in | 09 | 14 | | | |
| Fixed infrastructure | ≤ $400 per month for the prototype | 09 | 23 | | | |
| Copy delay to another region | p95 ≤ 5 s; alert at 10 s | — | 25 | | | |
| Write lease | 30 s, renewed every 10 s | — | 25 | | | |
| Download while travelling | p95 ≤ 20 Mbit/s | — | 12 | | | |
| World creation | ≤ 10 min, with progress and cancel | 05 | 14 | | Estimate from a throwaway workload, single-threaded: 83 s on x64 and 92 s on ARM64 at 500,000 samples, 37 s and 43 s at 250,000; 2.3 GB and 1.3 GB peak | [Decision 0002](decisions/0002-planet-size.md) |
| Global snapshot | ≤ 200 MB | 05 | 14 | | Estimate: 185 MB at 500,000 samples and 123 MB at 250,000, uncompressed; 131 MB of the 185 is event geometry, which sprint 13 must keep thinned | [Decision 0002](decisions/0002-planet-size.md) |
| Mass-balance tolerance | Definition pending: to be set from the measurement noise of the coarse erosion budget; owner sprint 14 | — | 14 | | | |
| Plausibility targets | Definition pending: calibration ranges to be stated in decision record 0006; owner sprint 13 | — | 14 | | | |
| Resident generated data | ≤ 1.5 GB on the client; ≤ 4 GB per active world on the service | 12 | 23 | | | |

## Profiles

Every row of the table above states the `release` value. `dev` is a coarser planet, not a cheaper run of the same one: at 60,000 global samples it cannot hold both invariants below at the release spacing, so it relaxes spacing and domain area instead.

Two invariants hold in every profile:

- **At least 16 global samples per domain**, the floor for outlining a domain's divides. This is why the 250,000-sample fallback keeps the domain area rather than the sample count.
- **A domain job of about 27,000 samples and a sub-basin job of about 52,000 samples**, so the per-job budget and the sprint 05 micro-spike mean the same thing in every profile.

| Quantity | `release` (500,000) | `release` fallback (250,000) | `dev` (60,000) |
|---|---|---|---|
| Global spacing | ~32 km | ~45 km | ~92 km |
| Global samples per domain | ~32 | ~16 | ~16 |
| Domain area | ~32,000 km² | ~32,000 km² | ~136,000 km² |
| Domain-tier spacing | ~1.1 km | ~1.1 km | ~2.2 km |
| Domain job samples | ~27,000 | ~27,000 | ~28,000 |
| Sub-basin area | ~1,000 km² | ~1,000 km² | ~1,000 km² |
| Sub-basin spacing | ~140 m | ~140 m | ~140 m |
| Sub-basin job samples | ~52,000 | ~52,000 | ~52,000 |
| Sub-basins per domain | ~32 | ~32 | ~136 |
| Tier cut-offs | level 6 / level 8, provisional | derived by the same rule | level 6 / level 8, derived in sprint 07 |

Consequences of the `dev` column: `dev` amplitude limits follow from its own spacing, so its tier cut-off levels are derived apart from `release` and say nothing about them, even while both are 6 and 8; its domains hold about 136 sub-basins rather than 32, so jobs-per-view figures measured on a `dev` world do not carry over to `release`; and no budget row in the table above is confirmed on a `dev` world. Sprint 07 estimates three rows on one, and each says so.

## Derived constraints

Rows that constrain each other. Neither is checkable alone, so both are stated here.

| Constraint | Follows from | Decided in |
|---|---|---|
| A view needing more than ~80 refinement jobs cannot meet the 5 s fully refined target: 8 concurrent jobs at 500 ms each finish about 16 jobs per second | Per-user caps, drainage refinement, new view | 12 |
| The 500 ms distant-edit target leaves about 250 ms for rebuild, serialization and transfer, because forwarding costs about 25 ms plus 100 ms each way | Edit to updated mesh, rebuilt-products radius | 22, 26 |
| A domain job of ~27,000 samples in 500 ms is about 18 µs per sample, which is the tightest per-sample budget in the plan; the 500 ms covers routing and accumulation over the domain's own samples, interpolation of the global model into them, and the detail noise evaluated for them, so the sprint 05 micro-spike must time all three | Drainage domain, drainage refinement | 05 |

## Tier cut-offs on the slice

The rule, which the contract freeze fixes, is in `src/core/terrain/cut-offs.ts`: a tier starts at the first patch level where leaving it and every finer one out could show as more than 1 pixel. A level is drawn no nearer than where its quads are 8 pixels wide, so an omission shows as 8 × metres left out ÷ metres per quad, whatever the camera and the screen. The metres are the declared limits of the stages left out, added up.

The plan gives the 8 pixels and no visible-error limit, so the 1 pixel is a choice made in sprint 07. The levels stay 6 and 8 for any budget from 0.98 to 1.39 pixels. Adding the limits up is a choice too, on the safe side: the height function mixes the river with the land instead of adding it, and without the river's 130 m the levels come out the same.

The limits are far from reached. In 4,000 places in ten parts of the slice the sub-basin tier moves the ground by at most 39 m of its 98 (p95 14 m), and all tiers together by 76 m; the domain tier alone reaches 113 m over both domains, of 450. The limits were not touched: they are what height bounds rest on, and lowering them would change them first.

What is left of the slice's features at each level, on the ground as its triangles have it. The error is the distance to the authoritative surface at 400 places, p95, in pixels with quads 8 pixels wide; it holds everything a level leaves out, tiers and octaves both.

| Level | Quad | River valley's depth | River channel | Fault | Vein | Cave mouth | Error |
|---|---|---|---|---|---|---|---|
| 4 | 9.0 km | 0% | 0% | 70% | 0% | closed | 0.04 |
| 5 | 4.5 km | 0% | 0% | 84% | 0% | closed | 0.08 |
| 6 | 2.3 km | 18% | 17% | 100% | 0% | closed | 0.10 |
| 7 | 1.1 km | 58% | 30% | 100% | 0% | closed | 0.14 |
| 8 | 563 m | 95% | 56% | 98% | 0% | closed | 0.13 |
| 9 | 281 m | 99% | 84% | 100% | 0% | closed | 0.11 |
| 10 | 141 m | 100% | 99% | 100% | 0% | closed | 0.11 |
| 14 | 8.8 m | 100% | 100% | 100% | 0% | open | 0.12 |
| 15 | 4.4 m | 100% | 100% | 100% | 100% | open | 0.11 |
| 17 | 1.1 m | 100% | 100% | 100% | 100% | open | 0.07 |

So the coarsest level that still shows each is: the fault 6, the river's valley 8, its channel as an unbroken line 10, the mouth of the cave 14 and the 6 m vein 15. The channel, the fault and the vein are given as the share of their length that shows. Below level 6 the fault's share means nothing, because the rock differs between any two places a quad apart.

## Source notes

Figures taken from external work, recorded here rather than in the generated documents. They are inputs to an estimate, never measurements of this project.

The tectonics paper (Cortial, Peytavie, Galin and Guérin; see [SOURCES.md](../SOURCES.md)) reports about 1.9 s per step at 500,000 samples, plus about 21 s each time it generates ocean crust and rifts plates, which it does every 20 to 120 million years. For 125 steps that is about 5 to 8 minutes, before adding drainage. Its figures for 250,000 samples give about 3 to 4 minutes. That is the authors' implementation. Sprint 05 timed a comparable TypeScript workload: [decision 0002](decisions/0002-planet-size.md).

The cost rows are a model, not a measurement: they multiply the plan's own workload figures by an assumed price list, and the hosting provider and region are still an open choice (research note 04). Assumed prices: $0.035 per vCPU-hour on ARM64 general-purpose hardware, $0.005 per GB-hour of resident memory, $0.10 per GB-month of disk, $0.05 per GB of egress (range $0.01–0.09), and $300 per month fixed for a managed PostgreSQL with a synchronous standby, Dex's database, the proxy and backups. On those prices, marginal cost per hour is about $0.01 idle, $0.09 in typical play (about one core, 2 Mbit/s), $0.21 in heavy travel (about two cores, 5.5 Mbit/s), and $0.61 for a player held at the caps (8 refinement jobs, 20 Mbit/s) — of which $0.45 is egress. At $0.01 per GB the at-the-caps figure falls to about $0.25; at $0.09 per GB it rises to about $1.00. World creation is about $0.05 of compute per world at 8 cores for 10 minutes, plus a 200 MB snapshot. Sprint 09 replaces the model with a measurement and a real price list. Egress is the largest single driver at the caps, which is why the per-user egress budget exists and why it is the first knob a cost ceiling turns.

## Rules

- A row may be revised by the sprint that owns it, with the measured value, the reason and the source recorded here.
- A row may not be left undefined. A row whose value cannot yet be stated is marked *Definition pending* and names the open question, the owner and the sprint that must settle it. Mass-balance tolerance and plausibility targets are in that state today.
- A cost ceiling is a budget decision owned by the project owner. A sprint measures against it and reports a breach; it does not change it. An estimate that disagrees with the ceiling is a reason to change the caps or the plan, not to move the ceiling.
- Values marked provisional are starting points to test, not results.
- Sizes and sample counts are generator parameters, so changing one creates a different planet. The `dev` profile is a separate planet for the same reason and is never compared against `release` hashes.
- A domain must contain at least 16 global samples to outline its divides; the profiles table derives each profile's domain area from that invariant.
- Tier cut-off levels are profile parameters derived from declared amplitude limits. The contract freeze fixes the derivation rule — a patch's level alone fixes its tiers — not the levels.
- History, global samples, domain and sub-basin sizes, formation cell, patch and brick sizes must be settled before the contract freeze in sprint 10. Cut-off levels follow from the amplitude limits of each profile and are confirmed with them: sprint 07 for `dev`, sprint 14 for `release`.
- Every sprint's *Numbers* section may claim only rows whose *Estimated in* or *Confirmed in* column includes that sprint, and every row's columns may name only sprints whose *Numbers* section claims it. A sprint claims a row only by naming it, with the exact quantity name from the table in backticks, on a line beginning `Estimates:`, `Confirms:` or `Re-checks:`; any other line in the section, including one that attributes a row to another sprint, claims nothing. `tools/numbers/sync.ts` parses those lines and checks both directions, and CI fails on a mismatch. A row marked *Definition pending* is exempt until it is settled; its owner and settling sprint are named in the value instead.
