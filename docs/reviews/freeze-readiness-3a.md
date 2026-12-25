# Freeze readiness after milestone 3a

**Date:** 2026-12-25 · **Sprint:** 07 · **Reviewed at:** `91fb09d` · **For:** sprint 10, gate G3

**Not ready to freeze.** Of the eight contracts, one has a draft document and seven have none. Projection,
the numeric rules and the comparison of revisions are settled in code and tests. Encoding, quantization, cache keys,
IDs and the edit schema each need a decision first. Three faults in the code touch what would be frozen or saved,
and one gap in the edit rules loses a player's digs at a deploy.

The cut-off levels are profile parameters and do not freeze. **The frozen item is the derivation rule:** a
patch's level alone fixes its tiers, and a tier starts at the first level where leaving it out could show.
See [Tier cut-offs](#tier-cut-offs).

This review read the code against `BUILD_PLAN.md`, `sprints/10-contract-freeze.md` and
`docs/contracts/partition.md`. What it calls *reproduced* was run on one x64 machine with throwaway
scripts, which are not in the repository. No code was changed.

**Since the review,** faults 1, 2, 3 and 5 are corrected and fault 4 is written down as a known limit; each says so
below, with the test that holds it. The slice kept every hash. Correcting them brought up two more: 6, corrected, and 7, which
sprint 19 corrects.
The rest of the text describes the code as reviewed, except where it says otherwise.

## Decisions needed before sprint 10

The owner is the project owner unless a sprint is named.

| # | Decision | Recommendation | Who |
|---|---|---|---|
| 1 | What the service does with an edit it recorded, or that a player still holds, when the schema or protocol version has moved on | **Decided and built**, see fault 1: look up the recorded outcome first; accept every schema version for at least the 30-day retry window; answer an unknown version with a status that keeps the edit, 426 | Done; the store is sprint 21 |
| 2 | Is density written as f64 or as its 129 codes in one byte | One byte. The values are already whole 128ths | Owner, before sprint 10 |
| 3 | Where the bounds of a patch's children travel: in the canonical bytes or beside them | Beside them, in the protocol, as sprint 11 has it. Then they do not touch the encoding, and the contract says so | Owner, with sprint 11 |
| 4 | Which channels, feature types, families and codes are reserved now for sprints 15 to 19 | Reserve the assay channel and the known feature types, and say whether adding a code at the end is a new version | Owner, with sprints 15, 18 and 19 |
| 5 | Does `generatorVersion` stay part of every random key | Decide knowingly: today a version that fixes one rounding error gives another planet for every seed | Owner |
| 6 | Is a change to cache keys, revisions or the edit schema a new `generatorVersion`, as sprint 10 says | No. They live in `src/protocol`, outside the bundle, and have versions of their own | Owner; it changes sprint 10 and the plan |
| 7 | May sprint 10 start while sprint 05 is open | Sprint 10 says its values were settled in 05, 07 and 09, but depends on 07 and 09 only. Add 05, or accept decision 0002 with ARM64 pending | Owner |

## Faults found

Worst first. None is reached by the slice as it is, and no test failed when they were found. The tests named below run on
`tests/fixtures/slice/faulted.ts`, the slice with one more fault, younger than every deposit.

### 1. A deploy with a new edit schema or protocol version drops a player's unconfirmed digs

**Corrected** after this review. What was found, at `91fb09d`:

`src/service/http/edits.ts:84` parsed the request, and answered 400 for an unknown `protocolVersion` or
`schemaVersion` (`src/protocol/edits.ts:140` and `:147`), before `:98` looked for a recorded outcome. The
client's queue takes 400 as final (`REFUSED`, `src/client/edits/queue.ts:46`) and removed the edit with every
edit chained after it.

The plan says that the service looks up (worldId, editId) first, and that a client keeps an unconfirmed edit
until its outcome arrives. It also says that unknown versions are rejected; it does not say how a retry
differs. Two things went wrong:

- An edit that **was applied**, whose answer was lost, was reported to the player as refused.
- Edits that never arrived were gone, though nothing was wrong with them.

*Reproduced* with the real service, transport and queue: three digs are queued, the first is applied and its
answer lost, then the version in the requests is one the service does not know. All three were settled as
`refused` and the queue was empty, while the world held the first. It happened for `schemaVersion` and for
`protocolVersion`.

The checks of a dig's size and reach (`editRefusal`, `:92`) also stood before the lookup. If a later build
narrowed a limit, a retry of an edit applied under the old one was refused in the same way.

**What was done:**

- The service reads the two IDs, authorizes, and gives a recorded outcome before it reads anything else.
  Neither the version, nor the operation, nor any limit of today but the request rate stands before that. A
  user who may not reach the world gets the same 404 as before, whatever the request holds.
- An edit without an outcome, of a version the service does not know, is answered with 426. 400 and 413 are
  left for what no version could apply.
- After a 426, or an answer in a protocol version it cannot read, the client's queue stops as `out-of-date` and
  keeps every edit, over a reload too. It lets another tab send, and the overlay says that the page is out of date.
- An edit stored under an old schema is sent in it by the new page. `src/protocol/edit-schemas.ts` holds the
  accepted versions and what turns each into today's operation, and says what is due when version 3 comes.
  There is only version 2 today.

**Held by** `tests/client/edit-queue-service.test.ts` (the reproduction above, for both versions, and an edit
of a made-up older schema), `tests/client/edit-queue.test.ts`, `tests/service/edits.test.ts`,
`tests/auth/access.test.ts` and `tests/viewer/digging.test.ts`.

### 2. A cavity that a younger fault has lifted loses its water when it is dug into

**Corrected.** `tableLevel` reads the links only while they are exact. Once a younger fault, a rift or hardened minerals have
changed the cavity, its open voxels decide. *Held by* `tests/deposits/faulted.test.ts`: "keeps its water when it is dug
into", and "whose floor minerals have raised over the water table" for the same mistake without a fault. The other
uses of the widened links only search: `dry` in `changedFluid` passes over what cannot have changed, and `cavityBricks`
lists bricks that may be open. Both stay right when the links are too wide. `connected.ts` had a fault of its own, number 6.

`src/core/deposits/place.ts:76` widens a deposit's links downward and upward by the throw of every younger
fault, because they are made for searching. `tableLevel` in `src/core/terrain/volume/apply.ts:76` takes that
lower end as the real bottom of the cavity, and decides that the cavity reaches the water table.

*Reproduced* by adding one fault to the slice: step 124, ordinal 1, crust 2, throw 40 m, reach 5 km, with the
whole flooded cavity on its raised side. The cavity is open from about 232 to 240 m and the table is at 206.9 m,
but the link's lower end is at 150.5 m. A dig of 2 m into it returns a body at 206.9 m with no volume of its own, and the 64,683
wet voxels in the changed bricks become 0. Raising the same cavity 40 m in its descriptor, without a fault, keeps
7,171 m³ standing at 231.2 m, which is what the plan asks for. (Raised that way it also meets the
drained cave, so the two worlds are not the same in everything else.)

The level is stored with the world, so a correction after the freeze changes saved worlds.

### 3. `queryFeatures` looks for a faulted deposit at the wrong heights

**Corrected.** Points, `lowMeters` and `highMeters` are those of today, and a piece is split where a younger fault crosses it.
*Held by* `tests/deposits/faulted.test.ts`, "features of deposits a younger fault has moved": the query finds each cavity
at every place inside its shape, on both sides, and not where it was before. "A passage that crosses a bent fault twice" holds
the harder case, and three hashes hold the slice's own bytes. Still so: where a fault passes beside a piece's line, through
the wall alone, the wall beyond it has no piece of its own, though the query finds the feature there.

`src/core/deposits/features.ts:149` gives a deposit's pieces the elevations at which it formed, plus uplift.
It leaves out younger faults, which `place.ts:76` allows for.

*Reproduced* with a fault through the drained cave: step 121, crust 2, throw 40 m, reach 5 km. The open cave
now lies at 187 to 197 m on one side and 270 to 273 m on the other; the feature says 225 to 239 m. Asked at each of
1,112 places inside the open cave, with 1 m of margin, the query finds the cave at none of them.

A feature set of a surface cell holds every depth, so the feature is still in it, but with wrong
`lowMeters`, `highMeters` and points. Those are canonical bytes: correcting them later changes hashes.

### 4. A cavity that a fault has cut in two still counts as one space

**Known limit, not corrected.** Sprint 19 owns it. It is stated in `src/core/terrain/volume/connected.ts`, in `src/core/README.md`
and in sprint 19's file. *Pinned by* `tests/deposits/faulted.test.ts`, the test whose name starts with "PROVISIONAL".

`src/core/terrain/volume/connected.ts:97` adds a whole network as soon as one dig opens any part of it. This is
known and provisional.

*Reproduced* with the fault of number 2 moved to longitude 45.0018, through the middle of the flooded cavity. The
halves stand 80 m apart. A dig into the lower half, at 156.5 m, empties the upper one at 229 to 252 m: 36,899 wet voxels
become 0, with rock between the two. Number 2 plays no part, since the lower half really is below the table.

### 5. A network's ID is not checked against where the network is

**Corrected for domains; sub-basins are checked only on request.** `openPlanet` refuses a network whose domain does not exist or
is not where its middle line lies. *Held by* `tests/terrain/slice-fixture.test.ts`, "refuses a network of a domain …". A
sub-basin needs a refinement, so `assertNetworkSubBasins(planet, refinements)` is a function of its own, called by the
tests alone ("the sub-basins that networks name").

**What stays unchecked:** the sub-basin, whenever a planet is opened. It could not be refused there even at no cost. The seed
shapes the ground, so sub-basins have other numbers under other seeds: the caves lie in 65 for the development seed and in
62 for the seed `hello`. In every world with another seed the slice's network IDs can therefore name a wrong sub-basin,
until sprint 19 makes the IDs in code. The walls of a passage are not checked either, only its middle line.

`assertDeposits` in `src/core/snapshot/deposits.ts` takes `domain` and `subBasin` from the file as they are. The slice opens with
its drained cave in domain 99, which does not exist, or in sub-basin 9999, or in the wrong domain; each gives a
different network ID. *Reproduced* by changing `owner` in the snapshot. Only the slice's own IDs are
tested (`tests/terrain/slice-fixture.test.ts`). Sprint 19 makes these IDs in code; until then, a wrong one
is frozen without notice.

### 6. A dig that reaches across a younger fault into a cavity did not open it

Found while correcting number 2, and **corrected**. `opensInto` in `src/core/terrain/volume/connected.ts` asked for the distance to the
cavity at the dig's centre, where the rock has moved with the centre's side of the fault. A dig of 3 m centred 1 m from the
fault broke into the flooded half beyond it and got no fluid body, so it stayed dry beside standing water. A dig that a
fault passes through is now decided voxel by voxel. *Held by* `tests/deposits/faulted.test.ts`, "a dig beside a fault that parts
a flooded cavity". The same question at the edge of a **rift** is not corrected: no cavity of the slice is older than one.

### 7. The levels in a fill history do not move with a younger fault

Found while correcting number 2, and **left to sprint 19**, which owns that file. `presentFill` in `src/core/deposits/fill.ts` adds uplift to the level up to which
something has filled a deposit, but not what younger faults did. *Reproduced* with `faultedSnapshot(THROUGH_CAVE)` and one more
entry in the flooded cavity's history, calcite of step 124 up to 188.5 m: without the young fault there is calcite 3 m below the
chamber's middle; with it, the same place, 40 m higher, is open and full of water, and the calcite is missing.

It changes what bricks hold, so it touches canonical bytes. For what has hardened the answer is plain: it moves with the
rock. For a fluid it is a decision, because a level that moves with the rock is no longer flat where the offset fades, and
two levels where a fault cuts it. A level of null, which fills the shape, is not affected; every cavity of the slice has that.

## The eight contracts

| Contract | State | Document |
|---|---|---|
| Projection | Settled | `docs/contracts/partition.md`, draft |
| Numerics | Settled on x64; the slice has not run elsewhere | None; the rule is in the plan |
| Encoding | **Open**: decisions 2, 3, 4 | None |
| Quantization | Rule settled, form in bytes **open**, main test missing | None |
| Cache keys | Form settled; what `planetId` covers is **open** | None |
| IDs | Cells and bricks settled; IDs from history and drainage **open** | Cells and bricks only |
| Revisions | Settled; no epoch has ever changed | None |
| Edit schema | Decision 1 is built; old edits in the log **open** | None |

### Projection

**Settled.** QSC with six faces, ownership from the 3D direction alone, the neighbour table, the frame.

**Held by** `tests/partition/qsc.test.ts` (40-digit values and PROJ), `quadtree`, `neighbors`, `edge-agreement`,
`crease` and `geometry.test.ts`, and the row `partition-vectors` of the cross-runtime harness.

**Open.** Nothing in the rule. The draft goes with the ID widths: the finest level 28 and the ownership
spacing of 2^44 lines cannot change apart. Splitting the draft into `projection.md` and `ids.md` is sprint 10's.

### Numerics

**Settled.** The allowlist of `Math` members, the project's own kernel, canonical zeros, little-endian
bytes, the self-test.

**Held by** `tests/numerics/lint-rule.test.ts`, `kernel.test.ts` and `selftest.test.ts`, the golden hash in
the self-test, and `tests/cross-runtime/`.

**Not covered.**

- The five `slice-` rows are the first that run whole generation, and they have only run on x64 here. Until CI
  has compared them, the claim for ARM64 and the browsers rests on the kernel and the vectors.
- The self-test hashes the kernel only. An engine that breaks something else passes it.
- No product of the slice has a golden hash. The tests compare runtimes with each other, so a change that moves
  every runtime alike passes. Sprint 10's golden set closes this; until then a changed planet goes unnoticed.

### Encoding

**Settled.** Little-endian, fixed field order, no NaN or negative zero, SHA-256 of the bytes before
compression, versions refused when unknown. `ENCODING_VERSION` is 2.

**Held by** `tests/contracts/encoding.test.ts`, with one golden hash of a fixture, `hash.test.ts`, and the row
`encoding-vectors`.

**Open.**

- **Density takes 8 bytes for 129 values.** It is 8 of the 10 bytes of every voxel, 262 kB of a brick's 328.
  Compression hides it on the wire (4.3 kB typical), not in memory, in hashing or in unpacking.
  `docs/numbers.md` already suspects hashing of being the longest part of the slow frames while digging.
- **Patches carry no bounds of their children**, which the plan asks for. Put into the bytes after the freeze,
  that is version 3.
- **The sets are closed.** A new channel, product type or feature type is a new version by the code's own rule.
  Sprint 18 needs assays. Feature types are fault, vein, intrusion, halo and cavity; the plan also
  names basins, folds, stratigraphic sequences and lava tubes.
- **Material and fluid codes** are positions in a list (`src/core/terrain/materials.ts`), and the encoding does not
  say what they mean. The contract must fix the codes and forbid reuse. I found no test that
  holds the order: they look codes up by name.
- **Feature IDs are text inside the bytes**, so a wider ID changes them too.
- **Meshes and collision data** have no encoding. The plan returns them with an edit, and sprint 20 makes them.

### Quantization

**Settled.** Density is a whole number of 128ths, rounded down after every operation, and an operation takes
the lower of two codes. So the order of overlapping digs cannot matter and a checkpoint can continue where a replay
would. The reasoning is in `src/core/terrain/density.ts` and it holds for digs.

**Held by** `tests/terrain/volume.test.ts` (whole 128ths; solid exactly from 1/2) and `digging.test.ts`.

**Open.**

- **The test that matters does not exist**: random edits, a checkpoint at a random point, compared with full
  replay. There is no checkpoint code. Sprint 10 lists the test, sprint 21 the code; sprint 10 needs at least
  a model of one.
- **"Take the lower code" only works for removing rock.** An operation that adds rock does not commute with a dig. If
  building is ever wanted, the contract should say that order counts.
- **Material is not stated.** A dug voxel becomes `void`; what a checkpoint stores for rock that is partly
  dug is unwritten.
- The band of two voxels to each side is a constant in the code, not a parameter. Changing it changes every brick.

### Cache keys

**Settled.** The two prefixes, `p:` and `w:`, one spelling per key, the product revision in the world key, and
which products a dig gives new keys.

**Held by** `tests/contracts/protocol.test.ts`, `tests/service/revisions.test.ts`,
`tests/service/edit-keys.test.ts`, which compares the changed keys with the products that changed, and
`tests/determinism/cache-independence.test.ts`.

**Open.**

- **One planet key can name different bytes.** Snapshot and drainage are files chosen by profile
  (`src/service/planets.ts`), and `planetId` covers the descriptor only. *Reproduced:* with every sample of the
  slice's snapshot 25 m higher, the same key for the same level 5 patch gives another hash. The plan forbids that. It
  is harmless while caches live in memory and worlds are disposable; the world file does check the data
  (`planetDataHash`). It ends when sprints 13 to 15 compute the data from the seed. **Until then no planet product may be
  cached on disk or outside the process.** Sprint 14 decides.
- For the same reason every seed gives the same continents today, and only the detail differs.
- **The encoding version is not in the key.** Two builds with different encodings answer one key with different
  bytes. That is right only if an encoding change is always a new `generatorVersion`, and nothing checks it.
- Keys spell IDs in decimal, not in the packed form of the partition contract. Both are canonical; the contract must
  name one for keys.

### IDs

**Settled.** Patch and brick IDs: widths, order, text, the reserved brick level.

**Held by** `tests/partition/ids.test.ts` and `bricks.test.ts` at full width; `tests/drainage/graph.test.ts` for the text
of domain, sub-basin and network IDs; `tests/terrain/slice-fixture.test.ts` and `tests/geology/slice.test.ts` for one
ID on both sides of the rift.

**Open.**

- **Five kinds are missing from the draft**: event (20 + 20 bits), regional feature (128), domain (32), sub-basin (48) and
  network (104), in `src/core/snapshot/ids.ts`. So are world, edit and fluid body IDs.
- **Sub-basins are numbered by the position of their outlet.** Any change to refinement that adds or moves one
  outlet renumbers those after it, and the network IDs with them. A saved fluid body lists network
  IDs. Within one `generatorVersion` that is safe. Sprints 16 and 17 will change the numbers.
- **A feature ID holds the formation cell**, level 7 today, which sprint 15 checks again. The level is a parameter, and the
  field has room for any.
- **Families are three**: vein, intrusion and halo, 8 bits. Sprint 15 needs basins, folds and faults; whether a
  regional fault is an event or a feature is not decided.
- A network ID assumes that a network stays inside one sub-basin. Opening a planet enforces the domain, not the sub-basin (fault 5).

### Revisions

**Settled.** (epoch, sequence), epoch first, two unsigned 32-bit fields, text `<epoch>.<sequence>`.

**Held by** `tests/contracts/protocol.test.ts`, `tests/service/revisions.test.ts`, `edits.test.ts` and
`tests/persistence/restart.test.ts`.

**Open.**

- **No code raises the epoch.** Comparison across epochs is tested as arithmetic; a world that has been through one
  is not. `readWorldFile` starts at the initial revision and accepts only the next sequence number, so it could
  not read such a world. Sprint 21 builds
  the store and the epochs, and sprint 25 moves a home region.
- What the sequence does at a new epoch, start again or go on, is not written down. The plan keeps the last surviving
  sequence of each earlier epoch, which suggests that both must be known.
- Which bricks a product reads, its halo included, decides its revision. That belongs in this contract or in
  cache keys, and today only the code says it.

### Edit schema

**Settled.** One operation, a dig: a sphere with its centre and radius in planet-fixed metres.
`EDIT_SCHEMA_VERSION` is 2, validated, stored and returned.

**Held by** `tests/contracts/protocol.test.ts` (versions told apart and read), `tests/service/edits.test.ts` and
`tests/terrain/digging.test.ts`.

**Open.**

- Decision 1 is no longer open: see fault 1. It settles edits on their way, not those in the log.
- **An old version is refused on disk.** `src/service/persistence/world-file.ts:275` will not start the
  service with an edit of a version it does not know, or a world of another generator (`:235`). Right while worlds are
  disposable; after the release a log must stay readable forever. Whether old edits are converted
  or replayed by their own rules is not written. The log keeps an operation as converted, beside the version it
  was sent in, so that version does not say which shape the saved operation has.
- **An edit's result depends on more than its bytes.** Constants in the core decide whether it is refused and
  what it does: the least radius, `MAX_SPACE_VOXELS`, the density band, 32 bins per voxel in the volume
  table. They are part of the generator version and of no parameter. The contract should list them.
- `fluidBricks` and `patches` are saved with each edit as results, not derived again on reading. A corrected rule leaves
  old worlds with the old lists.

## Tier cut-offs

**The rule is settled; the levels are not frozen and need not be.** `domainCutOffLevel` and
`subBasinCutOffLevel` are fields of each profile's parameters. `deriveTierCutOffs` in `src/core/terrain/cut-offs.ts`
derives them from the declared amplitude limits: a tier starts at the first level where the limits left
out show as more than 1 pixel, with quads 8 pixels wide.

**Held by** `tests/terrain/tier-cutoffs.test.ts`, which works the rule out a second time, and `tiers.test.ts`, which finds
no level written into the code.

| Profile | Levels | State |
|---|---|---|
| `dev` | 6 and 8 | Derived in sprint 07 |
| `release` | 6 and 8 | **Provisional.** Its limits are the same numbers as the `dev` ones, not measured; sprint 14 derives the levels |

To confirm at the freeze, because the plan does not give them: the budget of 1 pixel, adding the limits up
rather than taking the largest, and the width of a quad from the mean area of its level. The margins are thin: level 5 is at
0.97 pixels, so limits 3% larger start the domain tier one level earlier. A changed level changes the
planet, since levels are parameters, but not the contract.

`heightBounds` differs from the plan's wording. It rests on the tiers of the *parent* patch, not of the
patch itself, so that bounds are known before the patch's own tier is refined. `src/core/terrain/surface/bounds.ts` gives
the reason and `tests/terrain/bounds.test.ts` holds it. The plan should be corrected.

## Expensive to change after the freeze

Every row changes hashes, saved worlds, or both.

| What | Why it is expensive | Before the freeze |
|---|---|---|
| Canonical encoding | Every product hash, every golden hash and every cache | Decisions 2, 3 and 4 |
| Random keys | `generatorVersion` is in every key, so no version can correct a fault and keep the planet | Decision 5 |
| ID widths and text | IDs are in products, saved bodies, keys and random owners | Write all of them down; reserve families |
| Sub-basin numbers | They follow from refinement, which sprints 16 and 17 rewrite | State that they hold within one version only |
| Revisions | In every world key, saved edit and event | State what a new epoch does to the sequence |
| Edit schema | Old edits must be read for as long as worlds live, and stored ones for 30 days in browsers | The second is built, with decision 1. Say how the log is read |
| Results of an edit | Fluid levels are saved, so faults 2, 4 and 6 become part of old worlds | 2 and 6 are corrected; 4 is accepted until sprint 19 |
| Snapshot format | Not one of the eight, yet event, feature and network IDs come from it. Format 1 has only faults, rifts, mineralizations and solutions, no history of river levels, and lets each piece of crust be rifted once | Name it as not frozen. Sprints 13 and 14 will replace it |
| Drainage graph | Its domain IDs are in sub-basin and network IDs. Format 1 is written by hand | The same; sprint 14 |
| Deposit descriptors | A network or feature ID and every ore and cave voxel follow from them. The shapes are two: sheets and passages | Name them as not frozen; sprints 18 and 19 |
| Planet data by profile, not by seed | `planetId` does not cover it, so keys and saved worlds point at files that can change | No cache outside the process until sprint 14 |

The last four are not among sprint 10's contracts. That is right, since milestones 5 to 8 still change them, but
the freeze should say so. "The IDs are frozen" otherwise reads as if their contents were.

## Provisional items

| Item | Assessment | Blocks the freeze? |
|---|---|---|
| Water table (sprint 17) | Flat over a river's valley and a step to sea level at its edge (`src/core/drainage/water-table.ts`). A body's level comes from the first part that reaches the table, so a body across the step takes one side's level. The levels are saved, so sprint 17 changes edited worlds. Those are disposable until sprint 24 | No. The contract must not promise levels |
| Water wins over lava (19) | One line in `applyEdit` (`apply.ts:413`): all lava in the space becomes water, and its volume counts as water. The slice has no lava, so **no test runs it**. The body has one `fluid` field; if the two are to meet as rock, sprint 19 needs an operation result that changes material far from the dig | No, but leave room in the edit result |
| Networks cut by a fault count as connected | Fault 4, accepted in writing until sprint 19 and pinned by a test. A repair splits a network into parts, which touches what a network ID means and what a body lists | No, as a known limit. The contract must not promise that a network is one space, and should leave room for naming its parts |
| No deposit cut by a younger fault in the slice | **Closed.** The hand-written slice still has none, but `tests/fixtures/slice/faulted.ts` adds one that cuts the vein and the drained cave and lifts the flooded cavity, or cuts the flooded cavity. Shapes, links, features and water are tested on it. The cross-runtime harness does not run it | No |
| Levels in a fill history ignore younger faults | Fault 7: hardened minerals stay behind when a fault moves the rock. No deposit of the slice has such a level | No. How a deposit is filled is not among the frozen contracts. Sprint 19, which owns `fill.ts`, corrects it: hardened minerals move with the rock |
| Sub-basins that network IDs name | Fault 5: right for the development seed only, and not checked when a planet is opened. Worlds are disposable until sprint 24 | No. The contract must say that these IDs are not frozen before sprint 19 |
| `queryFeatures` looks at everything | Cost only. Four features today; order and result do not depend on it. Sprint 15's index must give the same bytes | No. Fault 3 was separate and is corrected |
| 400 and 413 drop edits after a deploy | Corrected: fault 1. It also happened for the protocol version | No longer |

## What 3a has not shown

- **No CI run covers the slice.** The last run on GitHub, 51693952255 at `64f5f09`, is older than sprints 06
  and 07. ARM64, Firefox, WebKit and Safari have not made one product of it.
- **Two instances on two architectures** have not been compared, for the same reason. Two on one machine agree.
- **No `release` planet has been generated.** The slice is `dev`, and says nothing about the hashes, the limits or the
  time of a `release` domain.
- **One region, with one river, one fault and one rift.** Two of the six faces meet there. Projection and IDs are
  tested on all six; drainage, deposits and digging are not.

## Before sprint 10 starts

1. Get a CI run over the slice, with ARM64 and the browsers.
2. Take decisions 1 to 7.
3. ~~Correct faults 1, 2 and 3~~: done, with 5 and 6, and the snapshot with a younger fault exists. Fault 7 is sprint 19's.
4. ~~Settle fault 4~~: accepted in writing until sprint 19.
5. Write the seven missing documents. Name the snapshot, the drainage graph and the deposit descriptors as not frozen.
6. Finish sprint 09. The contracts freeze only after both halves of the slice pass.
