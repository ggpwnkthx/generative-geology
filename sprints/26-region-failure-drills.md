# Sprint 26 — Region failure drills (milestone 11 exit)

**Milestone:** 11 · **Depends on:** 25 · **Unblocks:** nothing · **Status:** not started

## Goal

Region loss, a cut-off home region, a disaster and a deliberately altered generator are each drilled, and every milestone 11 exit item passes.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Region-loss drill | `tests/regions/region-loss.test.ts` | Losing one region leaves planets viewable elsewhere to players already signed in, even if it hosted the primary database |
| Home-region-loss drill | `tests/regions/home-region-loss.test.ts` | Losing a home region pauses edits; recovery never leaves two regions accepting them, even if the lost region is only cut off and still running |
| Disaster drill | `tests/regions/disaster.test.ts` | After a simulated disaster, lost edits stay within the stated limits — the last few seconds, or up to about 40 seconds if the region was cut off first — the player is told, and no cached product shows a lost edit |
| Altered-generator drill | `tests/regions/altered-generator.test.ts` | A region with a deliberately altered generator is detected and removed from service |
| Failover drill | `docs/measurements/failover-drill.md` | Run before release; records copy delay, lease behaviour and edit outcomes |
| Copy-lag fallback | `src/service/regions/` | If copying falls behind, editing pauses for the affected worlds until it catches up |
| Distant-region latency | `docs/measurements/distant-edit-latency.md` | Edit-to-updated-mesh p95 measured against a real distant region, at 200 ms and at 250 ms, with the budget broken down: client to nearby region, nearby region to home region each way, rebuild, serialization and transfer. The 500 ms target leaves about 250 ms for everything after forwarding, so the measurement names where it breaks |
| Cross-region sampling | `src/service/metrics/` | A random sample of products is compared across regions in production, not only in CI |
| Runbooks | `docs/runbooks/` | Region loss, cut-off home region, disaster recovery, generator rollout |

## Acceptance

All milestone 11 exit items pass *(BUILD_PLAN 11)*: identical unedited hashes from every region; ordered, never duplicated, never lost edits in normal operation; planets stay viewable after losing a region, including the one hosting the primary database; losing a home region pauses edits and recovery never leaves two regions accepting them, even when the lost region is only cut off; lost edits after a disaster stay within the stated limits, the player is told, and no cached product shows a lost edit; a region with a deliberately altered generator is detected and removed from service.

## Numbers

- Confirms: `Edit to updated mesh`.
- Records copy delay under failure and the stated edit-loss bounds as drill results; the copy-delay row stays confirmed in sprint 25.
- Records where the distant-edit target breaks, at 250 ms, so the limit is known rather than discovered by players.

## Out of scope

- Simultaneous players and shared worlds.
- Automatic home-region moves.
- A shared or CDN cache for unedited planets.
