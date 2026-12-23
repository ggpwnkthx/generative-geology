# Sprint 05 — Global simulation timing spike and planet-size decision

**Milestone:** 2 · **Depends on:** 02, 04 · **Unblocks:** 13 · **Gate:** G2 (planet size)

## Goal

The global simulation's cost is measured at three sample counts, and the sample count, history length and kernel choice are decided from measurements rather than from the tectonics paper's figures.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Throwaway simulation | `spikes/sim-timing/` (deleted at sprint end) | Runs plate motion, neighbour search, boundary tests, crust resampling, drainage ordering and erosion, with ocean-crust generation and plate rifting as often as the tectonics paper runs them |
| Refinement micro-spike | `spikes/refine-timing/` (deleted at sprint end) | Times the refinement inner loops — flow routing and accumulation over about 27,000 and 52,000 samples with the deterministic kernel — on both reference architectures; no geology, only the loops that run on the request path |
| Three configurations | same | 60,000, 250,000 and 500,000 samples, run on both reference architectures |
| Measurement report | `docs/decisions/0002-planet-size.md` | Wall time per step and total, peak memory, snapshot size and projected world-creation time at each sample count, with the temporary per-step storage cost included; plus the projected cost of one domain and one sub-basin refinement job |
| Decision | same | 500,000 samples, or 250,000 with the domain area kept (about 16 samples to outline each domain), or a WebAssembly core, or a shorter history — with the reason; and whether the refinement job meets 500 ms in TypeScript |
| Domain sizing note | same | The domain area and sample count that follow from the decision, since domains must be settled before the freeze |

The spike needs a realistic workload, not believable geology. Its code is discarded; only the numbers and the decision survive.

## Acceptance

- Estimated world-creation time, memory and snapshot size are recorded at 250,000 and 500,000 samples *(BUILD_PLAN 2)*.
- The projected cost of one domain and one sub-basin refinement job is recorded, because that job runs on the request path and sets per-view latency *(BUILD_PLAN 2)*.
- If 500,000 misses a limit, the fallback is chosen and recorded; if 250,000 also misses, WebAssembly or a shorter history is chosen *(BUILD_PLAN 2)*.
- If the refinement loops miss 500 ms in TypeScript, that is recorded here as a WebAssembly input, not discovered in sprint 16.
- The decision is made now, because domains must be settled before the contract freeze *(BUILD_PLAN 2)*.
- The spike directories are removed, or clearly marked as non-shipping and excluded from the build.

## Numbers

- History: 250 million years in 125 steps of 2 million years — estimated here.
- Global samples: 500,000, or 250,000 — decided here.
- World creation ≤ 10 min — estimated here.
- Global snapshot ≤ 200 MB — estimated here.
- Drainage refinement p95 ≤ 500 ms per job — inner loops estimated here, the whole job in sprint 16.

## Out of scope

- Any of this code reaching `src/core`. The real simulation is sprint 13.
