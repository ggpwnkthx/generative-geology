# Sprint 16 — Domain and sub-basin refinement

**Milestone:** 7 · **Depends on:** 14, 15 · **Unblocks:** 17 · **Status:** not started

## Goal

A drainage domain refines to about 1.1 km and splits into sub-basins, and only the needed sub-basins refine to about 140 m — each as a bounded job whose inputs come from its parent, never from solving upstream.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Domain job | `src/core/drainage/refine-domain.ts` | Refines a domain to ~1.1 km (about 27,000 samples), taking inflow points, inflow discharge and outlet from the global graph |
| Sub-basin division | `src/core/drainage/sub-basins.ts` | Divides the domain along the divides found at domain spacing; each sub-basin has about 840 domain-tier samples defining its divides; sub-basins numbered in a fixed order |
| Sub-basin job | `src/core/drainage/refine-sub-basin.ts` | Refines a sub-basin to ~140 m (about 52,000 samples), taking the same inputs from the domain result |
| Bounded cost | `src/core/drainage/` | Upstream domains are never solved on demand; each job's cost is bounded by its own area |
| Boundary agreement | `src/core/drainage/boundaries.ts` | Shared boundary elevations come from a function of the boundary's own ID, so both sides agree in any order |
| Sub-basin river levels | `src/core/drainage/river-levels.ts` | A sub-basin's old river levels stand as far above its own river as its domain's levels stand above the domain's outlet |
| Identifiers | `src/core/drainage/ids.ts` | Domain (domainId) from the global graph; sub-basin (domainId, subBasin) |
| Service integration | `src/service/jobs/refinement.ts` | Refinement jobs run through the scheduler; results go in the disk cache shared by every world on the same planet; parent terrain is shown meanwhile; a first visit may need both jobs |
| Tests | `tests/drainage/refinement.test.ts` | See acceptance |

## Acceptance

- Rivers flow downhill through sub-basin and domain boundaries to their outlet *(BUILD_PLAN 7)*.
- Those boundaries are not visible as artificial ridges *(BUILD_PLAN 7)*, including the two adjacent domains from the slice.
- Results are identical in any refinement order, and with empty caches or fully refined surroundings.
- Per-job refinement latency is within budget: p95 ≤ 500 ms per domain and ≤ 500 ms per sub-basin.
- If the job misses that budget, the cause is traced to the inner loops measured in sprint 05 before any change is made, because the contract is already frozen and only the implementation may move.

## Numbers

- Estimates: `Drainage refinement`.
- The estimate is the whole job, against the inner-loop cost measured in sprint 05; the whole-view figure is confirmed in sprint 17.

## Out of scope

- Water table, coastal continuation, open seabed and local detail bands (sprint 17).
- Blending overlapping neighbours away from river crossings, which is the recorded fallback if artificial ridges appear.
