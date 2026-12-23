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
  `tests/contracts/seed-normalization.test.ts` fails if another one does.
- **Erasable TypeScript only.** Relative imports carry their `.ts` extension and type-only syntax
  stays erasable, so the same files run under Bun and under Node's native type stripping.

## Layout

Directories appear as their first sprint lands. The planned layout is in BUILD_PLAN.md,
"Suggested project layout": `math/` and `random/` (sprint 02), `encoding/` (03), `partition/`
(04), `tectonics/` (13), `drainage/` (14), `geology/` (15), `deposits/` (18),
`terrain/{surface,volume,edits,meshing}/` (17, 20, 21).

## Today

| File | What it holds |
|---|---|
| `seed.ts` | The fixed development seed and `normalizeSeed`, which rejects unpaired surrogates and returns NFC bytes |
| `index.ts` | The package entry point |
