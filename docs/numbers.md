# Numbers

The only hand-edited copy of the numbers table. The tables in [BUILD_PLAN.md](../BUILD_PLAN.md) and [sprints/README.md](../sprints/README.md) are generated from this file by `tools/numbers/sync.ts` and CI fails when a generated copy is stale. Edit here, then regenerate.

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
| Planet radius | 6,371 km | — | 07 | | | |
| History | 250 My, 125 steps of 2 My | 05 | 14 | | | |
| Cave-level substeps | Up to 4 per step | — | 19 | | | |
| Global samples | 500,000 (250,000 fallback); `dev` profile 60,000 | 05 | 14 | | | |
| Drainage domain | ~32 samples, ~27,000 refined samples | — | 07 | | | |
| Sub-basin | ~1,000 km², ~52,000 refined samples | — | 07 | | | |
| Coastal domains | Seabed to ~200 m depth, 1–2 global samples beyond shore | 07 | 14 | | | |
| Tier cut-offs | Domain from patch level 6, sub-basin from level 8; derived from each tier's amplitude limit | — | 07 | | | |
| Formation cell | QSC level 7 in the event's crust frame | — | 07 | | | |
| Render patch | 64 × 64 quads, finest level 17 | — | 07 | | | |
| Excavation brick | 32³ voxels at 0.5 m; one lattice level | — | 07 | | | |
| Smallest cave passage | 2 m (4 voxels) | — | 07 | | | |
| Runtimes tested | Bun x64 and ARM64; desktop Chrome, Firefox, Safari | 01 | 02 | | | |
| Reference connection | 50 ms, 50 Mbit/s; 1% loss; UDP blocked | — | 09 | | | |
| Frame time | p99 ≤ 16.7 ms, no frame > 50 ms, ≤ 4 ms streaming work | 07 | 12 | | | |
| Patch request to drawable | p95 ≤ 200 ms generated, ≤ 120 ms service cache, ≤ 20 ms client memory | 09 | 12 | | | |
| Drainage refinement | p95 ≤ 500 ms per domain and per sub-basin | 05 (inner loops), 16 (job) | 17 | | | |
| New view, nothing cached | Coarse p95 ≤ 1 s, fully refined p95 ≤ 5 s | 12 | 17 | | | |
| Edit to updated mesh | p95 ≤ 200 ms near home region, ≤ 500 ms at 200 ms away | 09 | 22, and a real distant region in 26 | | | |
| Rebuilt-products radius | Radius around the player whose products return with the edit response | 09 | 22 | | | |
| Continuous digging | ~100 ms per edit, ≤ 8 edits awaiting an answer | 09 | 22 | | | |
| Edit retry window | 30 days | — | 21 | | | |
| Idle timeouts | Service 180 s, proxy 60 s, keep-alive 20 s | — | 09 | | | |
| Per-user caps | 8 refinement jobs, 1 world creation, 5 worlds | 09 | 23 | | | |
| Copy delay to another region | p95 ≤ 5 s, alert at 10 s | — | 25 | | | |
| Write lease | 30 s, renewed every 10 s | — | 25 | | | |
| Download while travelling | p95 ≤ 20 Mbit/s | — | 12 | | | |
| World creation | ≤ 10 min with progress and cancel | 05 | 14 | | | |
| Global snapshot | ≤ 200 MB | 05 | 14 | | | |
| Mass-balance tolerance | Eroded versus deposited plus exported volume, per step and cumulative | — | 14 | | | |
| Plausibility targets | Hypsometry, land/ocean fraction, plate count and speeds, boundary classes, drainage density, closed-basin fraction, elevation by setting | — | 14 | | | |
| Resident generated data | ≤ 1.5 GB client, ≤ 4 GB per active world on the service | 12 | 23 | | | |

## Derived constraints

Rows that constrain each other. Neither is checkable alone, so both are stated here.

| Constraint | Follows from | Decided in |
|---|---|---|
| A view needing more than ~80 refinement jobs cannot meet the 5 s fully refined target: 8 concurrent jobs at 500 ms each finish about 16 jobs per second | Per-user caps, drainage refinement, new view | 12 |
| The 500 ms distant-edit target leaves about 250 ms for rebuild, serialization and transfer, because forwarding costs about 25 ms plus 100 ms each way | Edit to updated mesh, rebuilt-products radius | 22, 26 |
| A domain job of ~27,000 samples in 500 ms is about 18 µs per sample, which is the tightest per-sample budget in the plan | Drainage domain, drainage refinement | 05 |

## Rules

- A row may be revised by the sprint that owns it, with the measured value, the reason and the source recorded here.
- A row may not be left undefined. If a sprint cannot settle one, it records the open question and the sprint that will.
- Values marked provisional are starting points to test, not results.
- Sizes and sample counts are generator parameters, so changing one creates a different planet. The `dev` profile is a separate planet for the same reason and is never compared against `release` hashes.
- History, global samples, tier cut-offs and the sizes of domains, sub-basins, formation cells, patches and bricks must be settled before the contract freeze in sprint 10.
