# Sprint 05 — Global simulation timing spike and planet-size decision

**Milestone:** 2 · **Depends on:** 02, 04 · **Unblocks:** 13 · **Gate:** G2 (planet size) · **Status:** complete, 2026-12-25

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

## Completion record

Closed on 2026-12-25. The decision is [0002](../docs/decisions/0002-planet-size.md): 500,000 samples, 125 steps, TypeScript.
Measured on the development host and, by [run 51814733342](https://github.com/ggpwnkthx/generative-geology/actions/runs/51814733342),
on an ARM64 and an x64 runner.

| Acceptance item | Evidence |
|---|---|
| Time, memory and snapshot size at 250,000 and 500,000 samples | 83 s on the host and 92 s on ARM64 at 500,000; 2.3 GB; 185 MB. Decision 0002, "World creation" and "ARM64" |
| Cost of a domain and a sub-basin job | Inner loops 31 and 55 ms on the host, 39 and 73 ms on ARM64. Decision 0002, "Refinement jobs" |
| A fallback if 500,000 misses a limit | Not needed |
| Refinement loops against 500 ms | Met on both architectures, except with 8 jobs at once on an x64 machine of two cores |
| The decision is made now | Yes |
| The spike directories are removed | `spikes/`, its workflow and its test are deleted. The code is in the history at `1744b5b` |

### Carried forward

- **Eight refinement jobs at once need as many cores.** Sprint 08 chooses the host by it, sprint 09 measures it, and sprint 16
  designs its erosion passes to it.
- **The event log has to stay thinned**: 131 of the 185 MB. Sprint 13.
- **Coastal catchments need a grouping rule** to reach ~32 samples per domain. Sprint 14.
- **Lattice noise must not call `randomUnit` per corner.** The core needs a function for it.

## Numbers

- Estimates: `History`, `Global samples`, `World creation`, `Global snapshot`, `Drainage refinement`.
- Only the inner loops of the drainage-refinement job are timed here; the whole job is estimated in sprint 16.

## Out of scope

- Any of this code reaching `src/core`. The real simulation is sprint 13.
