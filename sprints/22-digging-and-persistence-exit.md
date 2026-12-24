# Sprint 22 — Digging and persistence exit

**Milestone:** 9 · **Depends on:** 20, 21 · **Unblocks:** 23 · **Status:** not started

## Goal

The slice is extended to full digging use and every milestone 9 exit item passes as a named test, including restarts, eviction, database loss and epoch changes.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Restart and eviction test | `tests/persistence/restart.test.ts` | Digging across patch, brick and face edges survives a service restart and full cache eviction unchanged |
| Database-loss test | `tests/persistence/db-loss.test.ts` | Stopping the main database in the middle of a dig loses no confirmed edit and applies none twice |
| Retry test | `tests/persistence/retry.test.ts` | A retried edit applies once and returns its original outcome, including after compaction and with a changed predecessor |
| Compaction test | `tests/persistence/compaction.test.ts` | A fully compacted world with expired retry records reopens and continues its numbering; compacted and replayed results match bit for bit |
| Browser survival test | `tests/persistence/browser-queue.test.ts` | An unconfirmed edit survives a sign-in redirect and a browser restart |
| Epoch drill | `tests/persistence/epoch.test.ts` | After a simulated change of epoch, no checkpoint hides a new edit or restores a lost one |
| Tombstone test | `tests/persistence/tombstone.test.ts` | An edit resent after a deletion, inside and after the retry window, is rejected and the world stays deleted; a tombstoned world still counts against the cap until purged |
| Quantization test | `tests/persistence/quantization.test.ts` | Random edit sequences, checkpointed at a random point, match a full replay bit for bit |
| Cache-retention test | `tests/service/dig-locality.test.ts` | A dig leaves distant edited products cached |
| Fluid persistence tests | `tests/persistence/fluids.test.ts` | Draining a sealed cavity by tunnel leaves a persistent cave; joining a flooded cavity to a dry cave gives both one fluid level |
| Load-time test | `tests/persistence/load-time.test.ts` | Load time for a heavily dug area does not grow with total edit count |
| Edited-world determinism test | `tests/determinism/edited-world.test.ts` | The same descriptor plus the same ordered edits gives the same edited world, whatever the request order, worker count or cache state |
| Latency measurement | `docs/measurements/edit-latency.md` | Edit-to-updated-mesh p95 including the round trip, near the home region |
| Numbers update | `docs/numbers.md` | Edit to updated mesh, maximum edit reach, rebuilt-products radius and continuous digging confirmed or revised |

## Acceptance

All milestone 9 exit items pass *(BUILD_PLAN 9)*: restart and eviction durability; interrupted saves; database stop mid-dig; retried edit after compaction with a changed predecessor; unconfirmed edit survival; compacted world numbering; distant products stay cached; drained sealed cavity persists; joined cavities share one level; compacted and replayed results match bit for bit; epoch change safety; tombstone outlives the retry window; load time independent of edit count.

## Numbers

- Confirms: `Edit to updated mesh`, `Maximum edit reach`, `Rebuilt-products radius`, `Continuous digging`.
- The ≤ 500 ms figure at 200 ms away from the home region needs a real distant region and is confirmed in sprint 26.

## Out of scope

- Performance work beyond the edit path (sprint 23).
- Multi-region replication of edits (sprint 25).
