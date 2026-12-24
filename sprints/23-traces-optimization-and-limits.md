# Sprint 23 — Traces, profiling, optimization and limits

**Milestone:** 10 · **Depends on:** 22 · **Unblocks:** 24 · **Status:** not started

## Goal

Every number in the table, as revised, is met on the reference setup — reached by profiling first — and the whole security checklist and a backup restore pass.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Trace suite | `tests/traces/` | Cold, warm, high-altitude, surface travel, rapid rotation, cave and excavation traces, each a repeatable fixture with recorded metrics |
| Profile report | `docs/measurements/profile.md` | Where time goes in service and client, per trace, before any optimization |
| Optimizations | `src/core/`, `src/service/`, `src/client/` | Applied only where the profile shows a need: batch samples per patch or brick, reuse context and typed-array buffers, cache coordinate grids, keep conservative extents and spatial indexes for feature queries |
| Load tests | `tests/load/` | Queues and per-user limits hold under load, including the per-user egress budget; oversized edits, imports and request floods are rejected before generation starts |
| Numbers report | `docs/numbers.md`, `docs/measurements/numbers-report.md` | Every row of the table, as revised, measured on the reference setup with its trace and method; both generated tables regenerated from `docs/numbers.md` |
| Security checklist | `docs/security-checklist.md` | The whole list in research note 04 passes, including items that only apply at release, and including the two added since 3b: no cross-user browser-cache serving, and no resurrection of a deleted world |
| Backup and restore | `deploy/database/`, `docs/measurements/restore-trial.md` | Encrypted backups exist; a restore is performed in a trial; restored worlds have owners, because ownership records are in the backup; the snapshot is optional and its `snapshotHash` is compared whenever it is rebuilt |
| Regression gate | CI | All earlier exit tests run on every change |
| Budget guard | `tests/numerics/no-early-exit.test.ts` | Fails if generation stops early or reduces detail because a machine is slow; time limits are targets, never inputs |

## Acceptance

- Every number in the provisional table, as revised, is met on the reference setup *(BUILD_PLAN 10)*.
- All earlier exit tests pass *(BUILD_PLAN 10)*.
- Queues and per-user limits hold under load *(BUILD_PLAN 10)*.
- The whole security checklist in research note 04 passes *(BUILD_PLAN 10)*.
- Backups are restored in a trial *(BUILD_PLAN 10)*.
- No optimization changed planet bytes: golden hashes are unchanged, or the change is a recorded new version.

## Numbers

- Confirms: `Per-user caps`, `Resident generated data`, `Per-user egress budget`, `Cost per active user-hour, marginal`, `Cost per user-hour at the caps`, `Cost per idle-connected hour`, `Fixed infrastructure`.
- Any row still open at this point is confirmed here, and its *Confirmed in* column is set to 23; a blanket claim over rows confirmed earlier is not a claim the sync check accepts.

## Out of scope

- Client generation (sprint 24).
- Multi-region (sprints 25 and 26).
