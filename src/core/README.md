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
`drainage/` (14), `geology/` (15), `deposits/` (18), `terrain/{surface,volume,edits,meshing}/`
(17, 20, 21).

## Today

| Path | What it holds |
|---|---|
| `seed.ts` | The fixed development seed and `normalizeSeed`, which rejects unpaired surrogates and returns NFC bytes |
| `math/` | The deterministic math kernel: `sin`, `cos`, `tan`, `atan`, `atan2`, `exp`, `log`, `pow`, `cbrt`, `length`, `length3`, the fixed-order reductions and the total-order sort. [README](math/README.md) states the accuracy of each one |
| `random/` | Indexed randomness — a pure function of (seed, generatorVersion, feature kind, owner ID, index) — over a pure 128-bit hash |
| `encoding/` | The canonical byte encoding — fixed field order, little-endian, no NaN and no negative zero — the product codecs over it, and SHA-256 as the content hash. `utf8.ts` is the strict text codec the encoder and the seed module share |
| `partition/` | The equal-area QSC projection, the six face quadtrees with one owner per direction, packed surface and brick IDs, neighbours across face edges, the 16 m brick lattice, and normals, slopes and flow directions from 3D positions. The rules are in [docs/contracts/partition.md](../../docs/contracts/partition.md) |
| `parameters.ts` | The two named parameter sets, `release` and `dev`, the planet descriptor that carries one of them, and `planetId` |
| `selftest.ts` | The startup self-test: the short vector set hashed against a golden hash, plus a byte-order probe |
| `index.ts` | The package entry point |
