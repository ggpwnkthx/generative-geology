# Sprint 01 — Tooling, workspaces and skeletons

**Milestone:** 1 · **Depends on:** nothing · **Unblocks:** 02, 03 · **Status:** complete, closed 2026-12-23

## Goal

A clean checkout builds, lints, typechecks and tests on x64 and ARM64, and contains an empty-but-real shared core, Bun service and Vite/Three.js viewer.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Workspace root | `package.json`, `tsconfig.base.json`, lint config | `bun run typecheck`, `lint`, `build`, `test` all exist and pass |
| Shared core package | `src/core/` | Imports nothing from Bun, browser or network APIs; a test fails if it does |
| Service skeleton | `src/service/`, `src/service/workers/` | Bun HTTP server starts, serves a health endpoint, runs a worker pool that executes one job and returns a result |
| Viewer skeleton | `src/viewer/` | Vite + Three.js app draws a placeholder planet, has a camera, and reads a fixed seed |
| Test harness skeleton | `tests/` with the directories from the suggested layout | Each package has a smoke test; `tests/cross-runtime` exists and is wired into CI |
| CI | `.github/workflows/` or equivalent | Runs typecheck, lint, build and test on x64 and ARM64 |
| Reference hardware record | `docs/reference-hardware.md` | Service and client CPU, memory, OS, Bun version, browser versions |
| Numbers table | `docs/numbers.md` | Seeded with every provisional row, its estimating and confirming sprint, and empty measured-value, reason and source columns; the only hand-edited copy |
| Numbers sync | `tools/numbers/sync.ts`, CI | Regenerates the numbers table and the derived-constraints table in `BUILD_PLAN.md` and `sprints/README.md`, each between its own markers; CI fails when a generated copy is stale |
| Sprint-numbers check | `tools/numbers/sync.ts`, CI | Parses each sprint's *Numbers* section — claim lines beginning `Estimates:`, `Confirms:` or `Re-checks:` that name rows with their exact quantity names in backticks — and checks it against `docs/numbers.md` in both directions: a row whose *Estimated in* or *Confirmed in* column names a sprint that does not claim it fails, and a sprint that claims a row it does not own fails |
| Source record | `SOURCES.md` | Exists and is kept current: per research note, which external work is a reference and which is a port candidate, with licence status |
| Repository hygiene | `.gitignore` | Ignores `node_modules`, build output, `generators/*/build` and `spikes/` |
| Fixed development seed | `src/core/seed.ts` | One seed constant used by every dev and test path; exports the single pure normalization function (reject unpaired surrogates, return NFC bytes) that the service calls once at world creation; no other module may call `String.prototype.normalize` |

## Acceptance

- Typecheck, lint, build and tests pass on both architectures *(BUILD_PLAN 1)*.
- The core package has no platform dependency, enforced by a test rather than a convention.
- Reference hardware is recorded for both service and client *(BUILD_PLAN 1)*.
- `docs/numbers.md` is the only hand-edited numbers copy, and all four generated tables match it.
- The sprint-numbers check passes on the package as committed, and fails when a sprint claims a row it does not own or a row names a sprint that does not claim it.
- A new contributor can run the service and viewer locally with the commands in `README.md`.

## Completion record

Closed on 2026-12-23 in nine commits, `bd1e35f` to `a2d3e44`, on `main`. The closing run is [CI run 51463742067](https://github.com/ggpwnkthx/generative-geology/actions/runs/51463742067): all 12 jobs green, including `workspace (x64)` on `ubuntu-24.04` and `workspace (arm64)` on `ubuntu-24.04-arm`, each running typecheck, lint, the numbers check, build, 84 tests and the demo. `bun run demo` was also run from a fresh checkout of `a2d3e44`.

### Deliverables

| Artifact | Evidence |
|---|---|
| Workspace root | `bun run typecheck`, `lint`, `build` and `test` pass in both workspace jobs |
| Shared core package | `tests/contracts/core-platform.test.ts` fails on a platform import, a platform global or a declared dependency under `src/core`; `src/core/tsconfig.json` sets `types: []` |
| Service skeleton | `tests/service/service-smoke.test.ts` covers health, one job through the worker pool, worker and in-process agreement, protocol errors, the loopback guard and shutdown; `tests/service/service-build.test.ts` runs the bundle from `tools/bundle/service.ts` and checks health and a job on the bundled worker. The bundle's exit on SIGTERM was checked by hand |
| Viewer skeleton | `tests/viewer/viewer-smoke.test.ts`; loaded in headless Chromium 161.0.8219.4, where it drew the placeholder planet on one canvas and showed the seed, 26 seed bytes, the frame time and the service's health |
| Test harness skeleton | The 17 test directories of the `BUILD_PLAN.md` layout and `tests/fixtures/slice`, plus `tests/viewer` and `tests/tools`, each with a README; a smoke test per package in `tests/determinism`, `tests/service`, `tests/viewer` and `tests/tools`; `tests/cross-runtime` runs in CI as four matrix jobs and a compare job |
| CI | `.github/workflows/ci.yml`: the workspace on x64 and ARM64, cross-runtime and engine-check matrices over x64 and ARM64 × Bun and Node, and a fail-closed compare job for each |
| Reference hardware record | `docs/reference-hardware.md`: the development host as both service and client, with CPU, memory, GPU, OS, Bun 1.5.0, Node 24.22.3, Chromium 161.0.8219.4 and Firefox 159.0 |
| Numbers table | `docs/numbers.md`: 40 rows, each naming its estimating and confirming sprint, with measured value, reason and source empty |
| Numbers sync | `bun run numbers:check` runs in CI and fails on a stale copy; `tests/tools/numbers-sync.test.ts` covers a stale numbers table, a stale derived-constraints table and a broken marker |
| Sprint-numbers check | `tests/tools/numbers-sync.test.ts` covers both directions — a sprint claiming a row it does not own, and a row naming a sprint that does not claim it — plus a deleted claim, a claim on a row that does not exist, a claim line that names no row, and a missing *Numbers* section |
| Source record | `SOURCES.md` is present; one lead is still marked *Not yet reviewed* |
| Repository hygiene | `.gitignore`; nothing under `dist/`, `build/`, `node_modules/` or `spikes/` is tracked |
| Fixed development seed | `src/core/seed.ts`; `tests/determinism/seed.test.ts` covers NFC bytes, every UTF-8 length and unpaired surrogates; `tests/contracts/seed-normalization.test.ts` fails if any other module calls `.normalize()`; the same `seed-normalize` hash, `1bf6c8be…`, from Bun and Node on x64 and ARM64 |

### Acceptance

| Item | Evidence |
|---|---|
| Typecheck, lint, build and tests pass on both architectures | The closing run, `workspace (x64)` and `workspace (arm64)` |
| The core package has no platform dependency, enforced by a test | `tests/contracts/core-platform.test.ts` |
| Reference hardware is recorded for both service and client | `docs/reference-hardware.md`, both roles on the development host |
| `docs/numbers.md` is the only hand-edited numbers copy, and all four generated tables match it | `bun run numbers:check`, green in the closing run |
| The sprint-numbers check passes as committed and fails in both directions | `tests/tools/numbers-sync.test.ts` |
| A new contributor can run the service and viewer locally | `README.md`: `bun run dev:service` and `bun run dev:viewer` |

### Carried forward

- **Forbidden-operation lint rule.** `bun run lint` is plain ESLint in this sprint; the rule is sprint 02.
- **Browsers.** The cross-runtime harness runs under Bun and Node only. Chrome, Firefox and Safari are sprint 02: Firefox 159.0 is installed but Playwright 1.66.1 expects a newer build, and Safari is not available on Linux.
- **ARM64 runner hardware.** CI runs on `ubuntu-24.04-arm`, but that runner's CPU and memory are not recorded.
- **Seed normalization at world creation.** The service calls `normalizeSeed` once per placeholder job; "once at world creation" becomes literal when worlds exist.
- **Golden hashes.** None are committed; the cross-runtime reports are CI artifacts.
- **`Runtimes tested`.** Estimated here and confirmed in sprint 02.

## Numbers

- Estimates: `Runtimes tested`.
- Reference hardware is recorded here; the runtime list is confirmed in sprint 02.

## Out of scope

- The math kernel and lint rule for forbidden operations (sprint 02).
- Product, edit and event-stream endpoints (sprint 03).
- The `release` and `dev` parameter profiles (sprint 03).
- Any geology.
