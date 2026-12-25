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
`drainage/` (06 for hand-written graphs, landed; 14), `geology/` (15), `deposits/` (06, 18),
`terrain/{surface,volume,edits,meshing}/` (surface 06, landed; 17, 20, 21). `snapshot/` is an addition: the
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
| `drainage/` | The global drainage graph, the river courses it fixes, domain divides, and the two refinement jobs: a domain at ~2.2 km (`dev`) and a sub-basin at ~140 m |
| `terrain/` | Detail stages and their amplitude limits, tiers by patch level, 3D noise, rock materials, and `surface/`: the authoritative surface, render levels, height bounds and patches |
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
