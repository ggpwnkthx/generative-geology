# Core

The shared deterministic core. The service, the viewer and every test import this source, so a
change here changes the planet everywhere at once.

Rules, enforced rather than agreed:

- **No platform dependency.** Nothing in this package imports from Bun, Node, the browser or the
  network, and no code names a platform global (`Bun`, `process`, `window`, `fetch`, `Date`,
  `TextEncoder`, `crypto`, …). The package's `tsconfig.json` sets `types: []` and omits the DOM
  lib, so such a name does not typecheck; `tests/contracts/core-platform.test.ts` parses every
  file and fails on one that slips through.
- **One seed owner.** `seed.ts` is the only module that may call `String.prototype.normalize`.
  `tests/contracts/seed-normalization.test.ts` fails if another one does, and so does the
  forbidden-operation lint rule.
- **Only allowed arithmetic.** The numeric policy's `Math` allowlist and its order and environment
  sources are enforced by `tools/lint/forbidden-ops` over all of `src/core` and every generator
  bundle source. The self-test is `tests/numerics/lint-rule.test.ts`.
- **Erasable TypeScript only.** Relative imports carry their `.ts` extension and type-only syntax
  stays erasable, so the same files run under Bun, under Node's native type stripping and through
  Vite.

## Layout

Directories appear as their first sprint lands. The planned layout is in BUILD_PLAN.md,
"Suggested project layout": `encoding/` (03, landed), `partition/` (04, landed), `tectonics/` (13),
`drainage/` (06 for hand-written graphs, landed; 14), `geology/` (15), `deposits/` (06 for the slice, landed; 18),
`terrain/{surface,volume,edits,meshing}/` (surface and volume 06, landed; 17, 20, 21). Edits live in `volume/`. `snapshot/` is an addition: the
snapshot's format is read by all of them.

## Today

| Path | What it holds |
|---|---|
| `seed.ts` | The fixed development seed and `normalizeSeed`, which rejects unpaired surrogates and returns NFC bytes |
| `math/` | The deterministic math kernel: `sin`, `cos`, `tan`, `atan`, `atan2`, `exp`, `log`, `pow`, `cbrt`, `length`, `length3`, the fixed-order reductions and the total-order sort. [README](math/README.md) states the accuracy of each one |
| `random/` | Indexed randomness — a pure function of (seed, generatorVersion, feature kind, owner ID, index) — over a pure 128-bit hash. `lattice.ts` is the fast form for noise: the full key hashed once per octave, then integer mixing per lattice point |
| `encoding/` | The canonical byte encoding — fixed field order, little-endian, no NaN and no negative zero — the product codecs over it, and SHA-256 as the content hash. `utf8.ts` is the strict text codec the encoder and the seed module share |
| `partition/` | The equal-area QSC projection, the six face quadtrees with one owner per direction, packed surface and brick IDs, neighbours across face edges, the 16 m brick lattice, and normals, slopes and flow directions from 3D positions. The rules are in [docs/contracts/partition.md](../../docs/contracts/partition.md) |
| `snapshot/` | The global snapshot as typed, checked data: samples, plates, crusts, events in crust frames, deposit descriptors. Also its hash, the packed event, feature, domain, sub-basin and network IDs, and `crustFrames`, which carries places between a past step and today |
| `drainage/` | The global drainage graph, the river courses it fixes, domain divides, and the two refinement jobs: a domain at ~2.2 km (`dev`) and a sub-basin at ~140 m. `water-table.ts` is the one place that says where water stands in rock |
| `deposits/` | Every deposit through one code path: its shape where it formed, its place today, its fill history played through; and features as data |
| `terrain/` | Detail stages and their amplitude limits, tiers by patch level, 3D noise, rock materials, and `surface/`: the authoritative surface, render levels, height bounds and patches. `volume/`: samples at any depth, bricks, digging and fluid bodies |
| `parameters.ts` | The two named parameter sets, `release` and `dev`, the planet descriptor that carries one of them, and `planetId` |
| `selftest.ts` | The startup self-test: the short vector set hashed against a golden hash, plus a byte-order probe |
| `index.ts` | The package entry point |

## The surface

`openPlanet(descriptor, snapshot, graph)` checks its inputs against each other and prepares what does not depend
on a place. `surfaceContext(planet, store?)` adds a source of refinements. The surface functions take that context:

| Function | Gives |
|---|---|
| `sampleSurfaceBatch(points, channels, context)` | The authoritative surface: every tier, every octave |
| `sampleSurfaceLod(points, level, channels, context)` | What patches of a level draw |
| `requestPatch(id, channels, context)` | A `PatchProduct` |
| `heightBounds(cell, context)` | Conservative bounds for a cell on its own level and all finer ones |
| `coarserEdgeHeights(id, edge, context)` | A patch's edge as its coarser neighbour draws it |
| `sampleSurfaceNormals(points, stepMeters, context)` | Normals from 3D positions |

**One formula.** `terrain/surface/evaluate.ts` holds the height function. The value at a place depends on its 3D
position and the tiers, never on the patch or the batch, so patches of one level agree on shared edges bit for
bit, across cube faces too.

**No hidden cache.** A refinement job is a pure function of the planet and an ID. Without a store the core runs
it again for each call that needs it; with one (a `Map` will do) the caller decides what is kept. Results are
plain typed arrays, so they can be sent between workers or written to disk.

**Joins.** A job's erosion fades to nothing at its border, and what crosses a border — the river between domains,
the streams between sub-basins — is computed from the parent alone. Either side therefore gives the same bits,
and neither needs the other.

**Bounds.** They use the tiers of the next coarser level and count finer stages at their declared limits. A patch
can so carry its children's bounds without a refinement it did not need itself.

**Adding a stage.** Declare it in `terrain/stages.ts` and pass its result through `clampToStage`. Add its interval
to `terrain/surface/bounds.ts`.

## Deposits

A deposit is a descriptor: host rock, shape, storage type, ordered fill history. Nothing in the code asks what it
is called. `shape.ts` knows a signed distance and no contents, `fill.ts` contents and no shape, and
`evaluate.ts` puts them together for the volume and the surface alike.

A deposit is never moved. A place of today is carried back to the crust and step the deposit formed in, and looked
up there. A vein a rift has split is therefore one deposit with one ID, whose halves match. `host` names the rock it
formed in; it does not clip the shape.

**Younger faults** move a deposit with its rock. `PlacedDeposit.at` is the one answer to where it is. Its `links` are for
searching: they reach as far up and down as younger faults may have moved any place along them, and `linkReaches` narrows
that to what the faults did around the place asked about. Only while `linksExact` is true may anything read an answer from them.
Features follow the faults: a piece that one crosses is split there, and its points and elevations are those of today.
Where a fault passes beside a piece's line, through the wall alone, the part of the wall beyond it has no piece of its own;
`queryFeatures` finds the feature there all the same.

**Network IDs** name a domain and a sub-basin. `openPlanet` refuses a network that is not in the domain it names. It does
not look at the sub-basin: that needs a refinement, and sub-basins are numbered differently under every seed, while the
slice's file names one number. `assertNetworkSubBasins(planet, refinements)` checks it where a caller asks for it.

| Function | Gives |
|---|---|
| `queryFeatures(bounds, types, ageRange, planet)` | Faults and deposits that reach a column of ground, in order of age. Ages are steps, both ends included; `ALL_AGES` is every one |
| `cellBounds(planet, id)`, `brickBounds(planet, id)` | The column that holds a surface cell or a brick |
| `requestFeatures(id, planet)` | A `FeatureSetProduct` for a surface cell. No edit changes it |

## The volume

The volume functions take a `VolumeContext`: a surface context, optionally with `edits` and with `naturalBricks`, a
store for bricks as they were before any digging. Surface functions take the same context and show openings as the
material `void`; digging never moves a height.

| Function | Gives |
|---|---|
| `sampleVolumeBatch(points, channels, context)` | `density`, `material`, `fluid`, `cavity`, `saturation` at planet-fixed positions |
| `requestBrick(id, channels, context)` | A `BrickProduct` |
| `voxelBlock(id, margin, context)` | A brick with layers of its neighbours' voxels around it, for meshing |
| `cavityBricks(bounds, planet)` | The bricks natural cavities may open, found without generating any |
| `digBricks(operation, parameters)` | The bricks a dig changes, without evaluating a voxel. Throws `EditRefusedError` for a dig that is not allowed |
| `applyEdit(operation, context)` | What a dig changes: bricks, bricks whose fluid changes, patches it opens, and the fluid body it leaves |
| `withEdit(edits, operation, result, bodyId)` | The state after it. The caller names the body |
| `editsForBricks(edits, bricks, parameters)` | The part of the edits some bricks read, to send to a worker |

**The ground.** A place is solid exactly when it is not above the authoritative height and in no cavity or dig. Voxel
values are taken at voxel centres and depend on nothing but the position, so neighbours agree on shared voxels.

**Density** is a whole number of 128ths, 1/2 at the surface, changing over two voxels to each side
(`terrain/density.ts`). Every operation takes the lower of two such numbers, so the order of digs does not matter.

**A dig** is a sphere: a planet-fixed centre in metres and a radius of at least 1 m. It may change
`maxEditReachBricks` bricks, and the largest radius that can fit is therefore about 15 m, when its centre is at a
brick's corner. A tunnel is a row of digs.

**Fluids.** Connected open space that holds fluid, or that opens a sea or river, is one body with one level. If any
part of it reaches down to the water table, that is its level. Otherwise it keeps its volume, but stands no higher than
its lowest opening to the surface. A natural network counts as connected in itself, **even where a younger fault has cut
it in two and moved the halves apart**: opening one half then sets the level in the other too, through solid rock. That is
a known limit until sprint 19, which owns the parts of a network; `tests/deposits/faulted.test.ts` pins it. Where water and lava meet, the
body counts as water; sprint 19 decides that properly.

**Bounds of the search.** Connections are found from shapes, not voxels, starting at the new dig. A connected space may
hold at most `MAX_SPACE_VOXELS` = 2^25 voxels, counting each dig's box in full: 4 million m³, or 46,000 digs of 2 m
radius. An edit that would join more is refused. While a space is cut off from the water table, every edit to it
counts its volume again, so its cost grows with the space; otherwise only parts whose level changes are read.

**All of the edits.** `applyEdit` needs every dig and body of the world, since space can connect over any distance.
Bricks and patches read only the edits that reach them, and others change none of their bytes.
