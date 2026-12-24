# Sprint 21 — Durable edits, compaction and the browser queue

**Milestone:** 9 · **Depends on:** 09, 20 · **Unblocks:** 22 · **Status:** not started

## Goal

Edits are durable in a world's home region: ordered, transactional, retried safely by ID, compacted into checkpoints, and queued in the browser until the outcome arrives.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Home region | `src/service/persistence/` | Each world records a home region; edits are ordered and applied there alone |
| Transactional edit write | `src/service/persistence/edits.ts` | The edit and the world head update happen in one transaction; new sequence numbers come only from the world head; the second database copy is waited for before confirming; the edit's schemaVersion is stored with it |
| World head | `src/service/persistence/world-head.ts` | One record per world with current revision and latest editId, kept beside the edits and never removed by compaction |
| Tombstones | `src/service/persistence/tombstones.ts` | A deleted world's tombstone is durable and outlives the 30-day retry window, so a resent edit or a stale client cannot reopen the world; a tombstoned world still counts against the cap until it is purged |
| Tombstone purge | `src/service/persistence/tombstones.ts`, scheduled job | A tombstone is purged 60 days after the deletion — the retry window plus 30 days — and not before; until then the world keeps counting against the cap. Purging removes the tombstone and the world's remaining records together, and never reopens the world |
| Edit retry records | `src/service/persistence/retry.ts` | Saved in the same transaction as each edit: worldId, edit ID, outcome and revision; kept for the full 30-day retry window, separately from the edit log, so compaction does not remove them; no meshes stored |
| Edit lookup order | `src/service/edits/` | The service looks up (worldId, edit ID) before checking the predecessor; a known ID returns the recorded outcome and is not applied again; a client that changes an edit's predecessor after a lost connection keeps the same ID; edits older than the retry window are not resent |
| Out-of-order arrival | `src/service/edits/` | An early edit is held briefly, within a limit, until its predecessor arrives; otherwise a retryable "predecessor missing" answer is returned and not recorded as an outcome; if an edit is rejected, every edit chained after it is rejected too |
| Compaction | `src/service/persistence/compaction.ts` | When a brick exceeds a set number of operations, its final quantized density and material are written as a checkpoint with the full (epoch, sequence) of the last edit included, and the covered operations are removed in the same transaction; an operation spanning several bricks is dropped only when all of them are checkpointed |
| Fluid level records | `src/service/persistence/fluids.ts` | Changed fluid levels saved separately, one record per cavity network or fluid body, each with its full revision |
| Edited-product index | `src/service/edits/index.ts` | One index per world holding the product revision of every edited product, plus the edited bricks; it can be rebuilt from the revisions stored with edits, checkpoints and fluid levels |
| Epoch handling | `src/service/persistence/epochs.ts` | The epoch rises whenever a world's home region changes, including after a disaster; the world record keeps the last surviving sequence of each earlier epoch; revisions compare by epoch first |
| Browser queue | `src/client/edits/queue.ts` | Built in sprint 08; this sprint adds the durable counterpart: the client returns to the last confirmed state after a rejection, discards edits older than the retry window, and warns before sign-out if any remain unconfirmed |
| Export and import | `src/service/persistence/export.ts` | A world exports and imports; imported worlds are parsed as data and fully validated |
| Tests | `tests/persistence/*.test.ts` | See acceptance |

## Acceptance

- Interrupted saves recover.
- Stopping the main database in the middle of a dig loses no confirmed edit and applies none twice.
- A retried edit applies once and returns its original outcome, including after compaction and with a changed predecessor.
- A world whose edits have all been compacted and whose retry records have expired reopens and continues its numbering.
- Compacted and replayed results match bit for bit, for random edit sequences and not only the happy path.
- After a simulated change of epoch, no checkpoint hides a new edit or restores a lost one.
- A tombstone outlives the retry window: an edit resent after a deletion is rejected and the world stays deleted.
- A tombstone is purged only after the purge age, and a world deleted 59 days ago still counts against the cap.
- An edit with an unknown schemaVersion is rejected and changes nothing.
- Load time for a heavily dug area does not grow with total edit count.
- An unconfirmed edit survives a sign-in redirect and a browser restart.

## Numbers

- Confirms: `Edit retry window`, `Tombstone purge age`.

## Out of scope

- Copying to other regions and the write lease (sprint 25).
- Migration between generator versions, which the prototype does not offer.
