# 0002 — Planet size: 500,000 samples, 125 steps, TypeScript

**Date:** 2026-12-25 · **Sprint:** 05 · **Gate:** G2 (planet size) · **Status:** decided; confirmed on ARM64

## Question

How many global samples and how many steps can world creation afford, does the core stay in
TypeScript, and what domain area and sample count follow? The limits are 10 minutes and 200 MB per
world, and 500 ms per refinement job.

## Decision

| Choice | Decided | Why |
|---|---|---|
| Global samples | **500,000** (~32 km) | The full 125-step workload took 83 s, 14% of the limit |
| History | **250 million years, 125 steps** | A step costs 0.6 s and does not grow with time, so a shorter history buys nothing that is needed |
| Core | **TypeScript** | No measured limit is missed. No WebAssembly port is scheduled |
| Domain | **~32,000 km², ~32 global samples**, refined at ~1.1 km (~27,000 samples) | Follows from 500,000 samples. The 16-sample fallback is not needed |
| Sub-basin | **~1,000 km²** at ~140 m (~52,000 samples) | The larger of the two jobs takes 55 ms for its inner loops |

One figure is close to its limit: **the snapshot, 185 MB of 200 MB, of which 131 MB is event
geometry**. That is a constraint on sprint 13's event log rather than on the sample count; see
[Snapshot](#snapshot).

These are timings of a throwaway workload, not of the generator. They leave a margin of 7 times on
world creation, and the real simulation will use some of it.

## What was run

`spikes/run-all.ts`, on 2026-12-25. The code was throwaway and is deleted; it is in the history at `1744b5b`. The raw summary is
[0002-timing-spike-x64.json](../measurements/0002-timing-spike-x64.json).

| | |
|---|---|
| Machine | AMD Ryzen 7 5800X, 8 cores / 16 threads, 32 MB L3, 32 GiB, Linux 7.3.6 (the development host in [reference-hardware.md](../reference-hardware.md)) |
| Runtime | Bun 1.5.0, revision 9749a871a |
| Threads | One. The simulation and each job run on a single thread |
| Clocks | Wall time, and the CPU time of that thread alone (`process.threadCpuUsage`) |
| Repeats | Simulation: one full run and three 25-step runs per size, each in a new process. Refinement: four processes of 30 jobs per kind |
| Outside load | Other agents shared the machine. In the runs recorded here they kept 0.2 to 1.6 cores busy, and wall time was within 1% of CPU time. The measurement of eight jobs at once loads the machine by design |

A first set of simulation runs was thrown away. Up to 7 other cores were busy during it, and the
500,000-sample step had a median of 882 ms instead of 604 ms. **CPU time rose with it**, because the
load competes for cache and memory rather than only for time slices, so CPU time alone does not
correct for a busy host. The runner now waits for a quiet moment and repeats a run when other
processes kept more than 2.5 cores busy; it looks at the load, never at the result. No run in the
recorded set was rejected.

### The simulation workload

Every step: rotate every sample with its plate; rebuild the spatial index; find 8 neighbours for
every sample; classify boundaries; measure distance to convergent fronts over 1,800 km; apply uplift,
collision and subduction; choose sea level; compute rain; order drainage by priority flood; route
discharge, erode and deposit; store elevation and rock uplift.

Infrequent steps, counted separately: ocean-crust generation with resampling of all crust, and plate
rifting. The tectonics paper runs them every 20 to 120 million years. The workload runs **both every
20 million years, the dearest case**: 13 of each, including the one that ends the history.

At the end, once: a final drainage graph, division into domains, tracing of river-level histories,
then the snapshot and its SHA-256, through the core's own encoder and hash.

The kernel in `src/core/math` and the numeric policy apply throughout. The points are a Fibonacci
sphere, not the partition of sprint 04. The planet is not believable and is not meant to be, but
eroded and settled volumes agree to 1 part in 10¹², and a repeated run gives the same snapshot hash.

## World creation

**Measured.** Full runs of 125 steps; all three sizes ran to the end, so no total is extrapolated.

| | 60,000 | 250,000 | 500,000 | Limit |
|---|---|---|---|---|
| **Total, wall** | 7.8 s | 36.6 s | **83.3 s** | 600 s |
| Total, CPU of the thread | 7.8 s | 36.4 s | 82.9 s | |
| One step, median | 55 ms | 264 ms | 604 ms | |
| One step, p95 | 59 ms | 287 ms | 650 ms | |
| One step, CPU median | 55 ms | 262 ms | 602 ms | |
| Ocean-crust generation, median of 13 | 34 ms | 157 ms | 342 ms | |
| Rifting, median of 13 | 8 ms | 20 ms | 35 ms | |
| Setup, once | 0.1 s | 0.4 s | 0.8 s | |
| Finishing stage, once | 0.3 s | 1.0 s | 1.6 s | |
| **Peak memory** (resident) | 0.45 GB | 1.29 GB | **2.32 GB** | 4 GB per active world |
| of it, temporary per-step storage | 63 MB | 263 MB | 526 MB | |
| **Snapshot** | 38 MB | 123 MB | **185 MB** | 200 MB |

**Repeatability.** Step medians of the three 25-step runs were 53–55, 250–259 and 608–624 ms.
Adding up their steps, rare steps and finishing stage forecasts 83.6 s (83.6–85.7) for the full
500,000 run, against 83.3 s measured.

**Stability.** Mean CPU time per step at 500,000 samples, by quarter of the history: 597, 616, 595
and 611 ms.

**Interval.** With the rare steps every 120 million years instead, 60 steps had a median of 524 ms.
Steps get cheaper as overlapping crust is consumed, so the short interval used above is the dearer
one.

Where a step goes, in milliseconds:

| | 60,000 | 250,000 | 500,000 |
|---|---|---|---|
| Distance to fronts | 9.6 | 61.3 | 167.1 |
| Neighbour search | 15.2 | 64.2 | 131.1 |
| Sea level and rain | 10.6 | 45.1 | 101.5 |
| Drainage ordering | 3.0 | 18.9 | 51.7 |
| Erosion and deposition | 3.7 | 19.6 | 50.3 |
| Boundary tests | 4.7 | 18.6 | 34.7 |
| Index build | 3.9 | 15.9 | 33.5 |
| Uplift and collision | 2.5 | 13.3 | 27.2 |
| Plate motion | 1.2 | 4.4 | 8.9 |
| Per-step storage | 0.2 | 1.1 | 2.1 |

The two heap-driven stages, fronts and drainage ordering, grow faster than the sample count, as their
arrays leave the cache. Storing the per-step values costs almost no time; its cost is memory.

**Extrapolated.** One pass of drainage and erosion costs 102 ms at 500,000 samples. If sprint 14
needs ten passes inside each step instead of one, world creation rises by about 115 s, to about
200 s.

### Snapshot

At 500,000 samples, in MB: event log 131.4, per-sample values 28.0, positions 12.0, river-level
histories 5.6, drainage graph and domains 4.0, sample identity 3.5, plate rotations 0.2. Values are
stored as uncompressed doubles, which is generous.

The event log is large even though it is thinned to one point per plate, boundary kind and 72 km cell
(a formation cell) in each step, at 20 bytes a point. Two consequences for sprint 13:

- **Logging every boundary sample would break the limit**: 12.1 million points, about 295 MB in all.
- The log can take about 145 MB before the snapshot passes 200 MB. Quantizing a point to 10 bytes
  would bring the snapshot to about 119 MB. Both figures are arithmetic, not measurements.

The workload lets overlapping crust linger, so up to a quarter of its samples lie on a boundary. A
real simulation should log less.

### Domains

The final drainage graph at 500,000 samples cut into 42,215 catchments, because most coastal rivers
are only a few samples long. Grouping small neighbours gave **5,572 domains averaging 31 samples of
land**. Sprint 14 therefore needs a grouping rule: cutting the graph alone does not reach ~32 samples
per domain, and one history per catchment would take about 42 MB instead of 5.6 MB.

## Refinement jobs

**Measured**, against a 500,000-sample global model. "Inner loops" are the three things the derived
constraint names — interpolation of six global channels, the job's own noise bands with a warp, and
routing with accumulation — plus placing the samples and finding their neighbours. Figures are wall
time in milliseconds: the median of four processes' medians, with the range between processes.

| | Domain, 27,000 | Sub-basin, 52,000 |
|---|---|---|
| Place samples, find neighbours | 8.1 | 15.4 |
| Interpolation | 12.7 | 22.1 |
| Detail noise | 6.9 (5 octaves) | 11.8 (3 octaves) |
| Routing | 2.7 | 5.3 |
| Accumulation | 0.1 | 0.1 |
| **Inner loops, one pass** | **30.6** (29.8–31.0) | **54.7** (54.5–55.5) |
| CPU of the thread | 30.4 | 54.8 |
| Highest p95 of any process | 32 | 58 |
| First job in a new process | 57 (56–59) | 84 (81–87) |
| Per sample | 1.1 µs | 1.1 µs |
| **8 jobs at once** (the per-user cap) | 33.6 (32.9–37.5) | 60.8 (59.5–77.7) |
| Highest p95 with 8 at once | 55 | 86 |
| First job with 8 at once | 82 (72–89) | 127 (124–135) |
| Limit | 500 | 500 |

**The inner loops meet 500 ms in TypeScript**, using 6% and 12% of it. This is not the whole job.
Sprint 16 also divides sub-basins, matches boundaries, encodes and hashes.

It must also repeat erosion and routing until valleys form. One such pass takes 4.0 ms for a domain
and 8.0 ms for a sub-basin, so **about 115 and 54 passes fit** in what remains of 500 ms, or about 78
and 42 with eight jobs running. A design that needs hundreds of passes would miss the limit in any
language close to this speed. That is the figure sprint 16 should design to.

**Lattice noise must not call `randomUnit` per corner.** One call costs about 290 ns. A domain sample
needs 64 corner values, so the noise alone would take about 0.5 s per domain job and 0.8 s per
sub-basin job (arithmetic from the measured call). The spike hashes a seed once per octave with
`randomWords` and mixes the corners with integer arithmetic. The core will need such a function.

## ARM64: the decision stands

Measured on 2026-12-25 by [run 51814733342](https://github.com/ggpwnkthx/generative-geology/actions/runs/51814733342)
at `1744b5b`, on GitHub's `ubuntu-24.04-arm` and `ubuntu-24.04`. Each has 4 logical CPUs and 16 GB, and each part of the run
had a machine of its own. The raw summaries are
[0002-timing-spike-ci-arm64.json](../measurements/0002-timing-spike-ci-arm64.json) and
[0002-timing-spike-ci-x64.json](../measurements/0002-timing-spike-ci-x64.json). No run was rejected.

| 125 steps, wall | ARM64, Neoverse-N2 | x64 runner, Xeon 6975P-C | Limit |
|---|---|---|---|
| 60,000 samples | 9.2 s | 8.6 s | 600 s |
| 250,000 samples | 43.5 s | 38.9 s | 600 s |
| **500,000 samples** | **91.8 s** | 84.9 s | 600 s |
| One step at 500,000, median (p95) | 681 ms (714) | 618 ms (653) | |
| Peak memory at 500,000 | 2.19 GB | 2.14 GB | 4 GB |
| Snapshot at 500,000 | 185 MB | 185 MB | 200 MB |

**The snapshots are the same bytes.** At all three sizes the SHA-256 on both runners equals the one recorded above on the
development host.

| Refinement, inner loops, ms | ARM64, Neoverse-N2 | x64 runner, EPYC 7763 (2 cores, 4 threads) | Limit |
|---|---|---|---|
| Domain, one job at a time: median (highest p95) | 39.5 (41) | 44.3 (53) | 500 |
| Sub-basin, one job at a time | 73.5 (76) | 80.1 (84) | 500 |
| Domain, 8 at once | 79.5 (154) | 144.5 (221) | 500 |
| Sub-basin, 8 at once | 150.2 (292) | 272.8 (**806**) | 500 |
| First sub-basin job of a process, 8 at once: median (highest) | 407 (492) | 551 (683) | |
| Erosion passes that fit, domain and sub-basin, one at a time | 92 and 37 | 80 and 36 | |
| The same, 8 at once | 40 and 13 | 18 and **4** | |

Against what would have changed the decision:

| ARM64 result | Change | Seen |
|---|---|---|
| 500,000-sample total over 600 s (7.2 times the time here) | Use 250,000 samples, keeping the domain at ~32,000 km² with ~16 samples, if that total is under 600 s | No: 91.8 s |
| 250,000-sample total also over 600 s (16 times) | WebAssembly core, or a shorter history | No: 43.5 s |
| 500,000-sample total between 300 and 600 s | The size stands, but less than a factor of 2 is left for the real simulation. Decide on WebAssembly before the freeze in sprint 10, not in sprint 13 | No: 91.8 s |
| Either inner-loop p95 over 500 ms with 8 jobs at once (5.8 times) | WebAssembly core for refinement, before the freeze | No: the highest is 292 ms |
| Fewer than about 10 erosion passes fit in 500 ms | The same: the real job would have no room to iterate | No: 40 and 13 with 8 jobs at once, 92 and 37 alone |
| Peak memory or snapshot size differs materially | Not expected, since both follow from the arrays. Investigate before trusting the run | No: 2.19 GB and 185 MB, and equal hashes |

The 300 s and 10-pass rows are judgements about margin, not limits from the plan.

**Eight jobs need more than four logical CPUs.** Both runners had twice as many jobs as CPUs, unlike the development host with
its 16. ARM64 still kept the limits, with little to spare: 13 passes for a sub-basin against the 10 asked for. The x64 runner,
whose four CPUs are two cores, did not: two processes of eight had a p95 of 790 and 806 ms and no room for a pass, the others 316 to 334 ms and
room for four. The table above asks about ARM64, and the loops themselves are fast enough on that machine, so this changes neither the
planet nor the language. It is a condition on the hosting: **choose the machine, or the number of workers, so that no more
jobs run at once than it has cores.** The service starts one worker fewer than the logical CPUs, so four of them give it three; no such
machine was timed with three. Sprint 08 chooses it, sprint 09 measures it, and sprint 16 designs its passes to it.

A shared CI runner is not the hosted service. Sprint 14 confirms these rows on the real simulation.

## What this does not show

- The cost of the real simulation. Its rules may be dearer than these stand-ins, and it adds
  progress, cancellation and storage.
- Any geological plausibility.
- The whole refinement job, or its inner loops on the partition's own point set.
- The cost on the hosted service.

## What would reopen this

- The real 60,000-sample run at the start of milestone 5 costing more than about 7 times the 7.8 s
  here.
- An event log that cannot stay under about 145 MB.
