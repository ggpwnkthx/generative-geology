# Sprint 12 — Service scheduling, whole-view budget and network faults

**Milestone:** 4 · **Depends on:** 11 · **Unblocks:** 23 · **Status:** not started

## Goal

The service schedules generation by visible error under bounded concurrency, the whole view is budgeted rather than each job, and the client survives delay, loss, blocked UDP, dropped connections and expired sessions without losing edits or generating locally.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Priority queue | `src/service/jobs/queue.ts` | Ranks work by visible error; refines what the camera faces first, then its surroundings in the background |
| Bounded concurrency and sharing | `src/service/jobs/` | Identical requests share one job; a job stops only when no request needs it; per-user concurrency and rate limits hold |
| Whole-view budget | `src/service/jobs/budget.ts` | Counts the domains and sub-basins a view needs, including those it only partly covers; a 200 km radius has the area of 4 domains and 126 sub-basins but touches about 9 and 150 |
| Jobs-per-view measurement | `tests/streaming/jobs-per-view.test.ts`, `docs/measurements/jobs-per-view.md` | Measured on the slice and projected to full scale, for the 90° view (about 45 jobs) and the full circle (about 130); the report states jobs per view **and** the implied time at the per-user cap of 8 concurrent jobs. The slice runs the `dev` profile, whose domains hold about 136 sub-basins instead of 32, so the report states the domain and sub-basin areas its projection assumes — the `release` values in `docs/numbers.md` — and never presents a `dev` measurement as a `release` figure |
| Cap decision | `docs/decisions/0005-refinement-cap.md` | Records whether the 8-job cap and the 5 s fully refined target can both hold: at 500 ms per job the service finishes about 16 jobs per second, so a view needing more than about 80 jobs cannot meet 5 s. A breach is decided here — raise the refinement cap, cut per-job cost, or widen the visible-error limit for distant terrain — not tuned away later |
| Bounded service caches | `src/service/cache/` | Memory and disk caches with eviction; evicted data regenerates identically; refined domains and sub-basins go in the disk cache shared by every world on the same planet, because they are slow and never affected by edits; edits are not cache entries |
| Prefetch | `src/client/selection/prefetch.ts` | Bounded prefetch from travel speed and measured latency |
| Reconnection | `src/client/requests/reconnect.ts` | On a dropped connection the client keeps showing validated cached data, pauses edits and reconnects; it does not generate replacements |
| Network-fault tests | `tests/streaming/faults.test.ts` | Added delay, 1% packet loss, blocked UDP, lost connections and expired sessions, each without client generation and without an edit lost or duplicated in transit; the browser queue from sprint 08 is what makes the session cases pass |
| Metrics | `src/service/metrics/`, `src/viewer/overlay/` | Cold and warm patch latency p50/p95, per-frame CPU and GPU time, worker queue depth, bytes resident, cache hit rate, generation calls per visible patch, bytes sent, edit remesh latency and travel speed, with latency split into queue, generation, transfer and upload |
| Channel discipline test | `tests/streaming/channels.test.ts` | Only requested channels are evaluated; ordinary distant surface meshes never trigger ore queries |

## Acceptance

- Traces at the reference connection show no missing terrain, and the whole-view budget is applied rather than per-job *(BUILD_PLAN 4)*.
- The number of domain and sub-basin jobs per view is measured on the slice and projected to full scale *(BUILD_PLAN 4)*.
- Added delay, packet loss, blocked UDP, lost connections and expired sessions are handled without client generation and without an edit lost or duplicated in transit *(BUILD_PLAN 4)*. Survival of a *confirmed* edit across a service crash or database loss is a milestone 9 item and is not claimed here.
- The cap decision is recorded: either the 8-job cap and the 5 s target both hold for the measured views, or one of them changes here.
- Time limits are treated as targets, never as inputs: no test may pass because generation stopped early or reduced detail.

## Numbers

- Confirms: `Frame time`, `Patch request to drawable`, `Download while travelling`.
- Estimates: `New view, nothing cached`, `Resident generated data`.
- Decides whether the per-user refinement cap and the whole-view target can both stand (see the cap decision record).

## Out of scope

- Meeting every number in the table under full load (sprint 23).
- Client generation (sprint 24).
