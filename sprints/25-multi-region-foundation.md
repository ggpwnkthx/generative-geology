# Sprint 25 — Multi-region foundation

**Milestone:** 11 · **Depends on:** 24 (the lease store may be stood up earlier) · **Unblocks:** 26 · **Status:** not started

## Goal

A second region on a different continent serves the same planets with identical hashes, edits made through a distant region appear in order, and no region can accept edits for a world without holding its write lease.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Write-lease store | `deploy/regions/lease-store/` | Small store with members in three locations; a 30 s lease renewed every 10 s; a region that is cut off cannot renew its own; a region accepts edits only while it holds the lease |
| Region deployment | `deploy/regions/` | Second region on a different continent, then more as players need them; each service is unreachable except through its proxy |
| Routing | `deploy/proxy/routing` | Players reach a nearby healthy region under one hostname; protocol code is unchanged across HTTP versions |
| Region admission | `src/service/regions/admission.ts` | A region serves a world only if it runs that world's `generatorVersion` and has passed its golden hashes |
| Version rollout | `tools/generators/rollout.ts` | A new generator version reaches every region before any new world may use it |
| Snapshot copy | `src/service/regions/snapshots.ts` | Global snapshots are copied between regions and `snapshotHash` is checked; snapshots are copied to save time, not because they cannot be regenerated |
| Edit replication | `src/service/regions/replication.ts` | Users, linked logins, world records, descriptors, world heads, world tombstones, edits, edit retry records, checkpoints, changed fluid levels and fluid bodies are copied as one stream in transaction order, so a checkpoint never arrives before the edits it contains |
| Session copy | `src/service/regions/sessions.ts` | Sessions are copied to every region so players can keep viewing if the primary database is lost |
| Session revocation | `src/service/regions/sessions.ts` | A sign-out or expiry reaches every region within the bound stated in research note 04: revocation is pushed, or an open event stream re-checks the session at least every 30 seconds, so a 60-second session cache cannot leave a stream open indefinitely |
| Data-location and privacy review | `docs/regions.md` | Records which fields are replicated to which region, the legal basis for each, and what is deliberately not copied; no second region holds real users' data before this is on record |
| Minimum-revision rule | `src/service/regions/` | A product request names the minimum world revision it needs; a region that has not received it waits briefly, then asks the home region, and never answers with older data as if it were current |
| Edit forwarding | `src/service/regions/forward.ts` | Edits are forwarded to the home region, which alone assigns sequence numbers; it rebuilds the affected products and returns them with the edit response; the forwarding region caches them |
| Player area notice | `src/client/`, `src/service/regions/` | The nearby region tells the home region which area the player is in, so the home region keeps the surrounding bricks ready |
| Home-region move | `docs/runbooks/move-home-region.md`, `src/service/persistence/epochs.ts` | A supervised procedure moves a world's home region and raises its epoch |
| Copy-delay alerting | `src/service/metrics/` | p95 copy delay ≤ 5 s, alert at 10 s |
| What is never copied | `docs/regions.md` | Patches, bricks and features are never copied; each region generates its own |

## Acceptance

- Unedited products requested from every region have identical hashes *(BUILD_PLAN 11)*.
- Edits made while connected to a distant region appear in order and are never duplicated or lost in normal operation *(BUILD_PLAN 11)*.
- A region that does not hold the write lease refuses edits for that world.
- A region running the wrong generator version or failing its golden hashes serves nothing.
- A sign-out closes open event streams in every region within the stated bound.
- No real user data is stored in a second region before the data-location review is on record.

## Numbers

- Confirms: `Write lease`, `Copy delay to another region`.

## Out of scope

- Failure drills and disaster behaviour (sprint 26).
- Moving a world's home region automatically, which is deferred beyond the prototype.
