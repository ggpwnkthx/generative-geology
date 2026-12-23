# Running in many regions

## Why determinism makes this practical
Players will be spread around the world, and distance sets a minimum delay. Services therefore need to run near them. Because one seed and generatorVersion give identical bytes everywhere, regions need no shared copy of the terrain. Each generates what its own players need.

Edits are different. They come from players, not the seed, so they can never be regenerated.

| Data | Same everywhere because | Between regions |
|---|---|---|
| Descriptor (seed, version, parameters) | It is copied | Replicate; tiny |
| Global snapshot | It is deterministic | Copy and check snapshotHash; regenerating takes minutes |
| Unedited patches, bricks, features, refined domains and sub-basins | They are deterministic | Never copy; generate and cache locally |
| World heads, edits, edit retry records, checkpoints, changed fluid levels, fluid bodies | The home region orders them | **Replicate as one stream in transaction order; irreplaceable** |
| Users, linked logins, sessions, world records (owner, home region, epoch), world tombstones | One primary database | Replicate for reading; a tombstone must reach every region, or a deleted world comes back |

## One home region per world
If two regions accepted edits to one world, they could assign the same sequence number to different edits, and the worlds would diverge. Identical generators cannot fix that.

- Every world has one home region, normally the region where it was created. Only that region orders edits.
- Players connect to a nearby region for all generated data. That region forwards edits to the home region.
- The home region returns rebuilt meshes and collision data near the player with the edit response, and the nearby region caches them. Replication may take seconds, so fetching them separately would usually need a second trip to the home region.
- The nearby region reports the player's area so the home region can keep the surrounding bricks ready.
- Edited products include worldId and their product revision in their key: the last edit that affected them. Each request separately names the minimum world revision it needs. A region behind on replication waits or asks the home region, so in normal operation a player always sees their own finished edit.
- The home region confirms an edit once its database has written it to two copies, then copies it elsewhere in the background. PostgreSQL's synchronous replication makes a commit wait until both copies are on disk: https://www.postgresql.org/docs/current/warm-standby.html. Use a managed database with a synchronous copy in another zone, or run two standbys and wait for either. With only one standby, losing it would block every edit.

**Accepted loss.** If an entire home region is destroyed, edits not yet copied are lost: normally a few seconds' worth. A region that is cut off first may accept edits for up to 30 more seconds, until its write lease runs out, so up to about 40 seconds' worth can be left behind when its worlds move. This was chosen over waiting for a distant region on every edit. Losing one machine or one data copy loses nothing. Measure the copy delay continuously, aiming for a p95 of 5 seconds and alerting at 10.

**Recovery must not reuse a revision.** Suppose edits 101 to 103 are lost and the new home region continues from 100. Its next edit is also numbered 101, yet differs from the old one. If cached products were keyed by sequence alone, some players would see terrain from the lost edit. Every edit revision is therefore (epoch, sequence), and recovery starts a new epoch. Checkpoints and fluid levels store the full revision too.

- Take the last surviving sequence of the old epoch from the copied world head, and record it. Products from that epoch remain valid up to that point; discard any beyond it.
- Because world heads, edits and checkpoints are copied in transaction order, a surviving checkpoint contains only surviving edits. Verify this during recovery, and refuse to reopen the world if a checkpoint or fluid level is newer than the world head. Do not compare with the newest surviving edit instead: compaction removes edits, so a healthy world that has been quiet for a while would be refused.
- Clients compare their revision on reconnecting, remove invalid products and tell the player which recent changes were lost.
- If the failed region returns, keep its uncopied edits for inspection. Never merge them automatically, because later digging may conflict.
- A tombstone is copied like a world record and is never rolled back by recovery: a world deleted before the failure stays deleted.

**Moving a home region.** Each world record has an epoch number. For a planned move, stop edits, let the new region catch up, then raise the epoch and name the new home in one transaction. If the old region cannot be reached, its write lease must run out first. Every region rejects copied edits that carry an old epoch. Begin with operator-approved moves; automatic failover can wait.

**Write leases.** An epoch number alone cannot stop a region that has been cut off, because that region cannot learn that the epoch has risen. A region may therefore accept edits only while it holds a write lease.

- A lease lasts 30 seconds and is renewed every 10. The region counts from the moment it sent the renewal, and stops a few seconds early so that edits in progress finish in time.
- Leases come from a small store, such as etcd, with members in three locations. Granting one needs a majority, so a region that is cut off cannot renew its own: https://etcd.io/docs/v3.6/faq/. With two service regions, the third member is a small machine somewhere else.
- Do not keep leases in the primary database. It sits in one of the regions, so if that region were cut off, it would keep renewing its own lease. Which copy of the database is primary should itself depend on the store, as Patroni does for PostgreSQL: https://patroni.readthedocs.io/en/latest/dcs_failsafe_mode.html
- To move worlds away from a region that cannot be reached, block its renewals, wait for its lease to run out, then raise the epoch. When the region returns, it must reload which worlds it owns before accepting edits.
- Edits never wait for the store, so they are no slower. The cost is that a region cut off from the other two locations stops accepting edits, even from players next to it.

## Routing and sessions
- Use one hostname, with latency-based DNS or a global load balancer directing players to a healthy region. One hostname keeps the session cookie valid everywhere.
- Store sessions in the primary database and copy them to every region. A region normally checks the primary and may cache the answer for up to 60 seconds, so sign-out can take that long to reach every region. Open event streams are the exception that must not be left open-ended: a revocation is pushed, or the stream re-checks the session at least every 30 seconds, so the delay is bounded by design rather than by the cache.
- If the primary cannot be reached, a region accepts its own copy of a session for viewing only, until the session's normal expiry. A sign-out made in the meantime reaches that region only when contact returns.
- Dex keeps one issuer address for all regions.
- Event streams are not resumed across connections. Each new connection starts with the current world revision, the edited-product index for the player's area and job states, so moving to another region cannot skip a change.

## Keeping regions identical
1. **Release in two steps.** Install the new generatorVersion in every region and pass golden hashes first. Only then allow new worlds to use it.
2. **Keep old generators.** A region must hold the frozen bundle of every version used by the worlds it serves, and check each bundle's hash at startup. The prototype has no migration between versions.
3. **Audit continuously.** Pick random unedited products, generate them in two regions and compare hashes. On a mismatch, compare with a third region, remove the odd one out from generation and alert an operator.
4. **Mix processors on purpose.** Test x64 and ARM64 together, since providers offer different hardware by region.
5. **Record provenance.** Log generatorVersion, runtime version, processor and region with each hash, but keep them out of the hashed bytes.

## When something fails
| Failure | Effect |
|---|---|
| A nearby region fails | Players move to another; the first visit is slower because its cache is cold |
| A world's home region fails | The planet and replicated edits stay viewable; editing pauses until recovery or a move; if the region is destroyed, the last few seconds of edits are lost |
| Regions lose contact with each other | Signed-in players can keep viewing unedited terrain and edits already copied to their region; edits away from home pause; a region cut off from the lease store stops accepting edits within 30 seconds |
| The primary user database fails | Signed-in players can keep viewing until their sessions expire; editing, new sign-ins and linking stop until it returns or another copy takes over |
| One member of the lease store fails | No effect; the other two still form a majority |
| Two members of the lease store fail | Editing pauses everywhere; viewing continues |

## What to build now
Milestones 1 to 10 use one region but include everything that would be hard to add later: identical hashes, revisions with an epoch in every edited product's key and every checkpoint, a home region and a world head for each world, unique edit IDs, stateless generation workers, and a single check, made before every edit, of whether this region may accept it. With one region, that check always passes. Milestone 3a proves the main assumption by running two independent instances on different processors. Milestone 11 adds real regions.

Before storing users' data in several countries, check the privacy and data-location rules that apply. Replicate only what a region needs. This is a deliverable of sprint 25, not a background assumption: the review records which fields cross which borders and on what basis, and no second region holds real users' data before it is on record.
