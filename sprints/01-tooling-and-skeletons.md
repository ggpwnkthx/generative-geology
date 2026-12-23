# Sprint 01 — Tooling, workspaces and skeletons

**Milestone:** 1 · **Depends on:** nothing · **Unblocks:** 02, 03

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

## Numbers

- Estimates: `Runtimes tested`.
- Reference hardware is recorded here; the runtime list is confirmed in sprint 02.

## Out of scope

- The math kernel and lint rule for forbidden operations (sprint 02).
- Product, edit and event-stream endpoints (sprint 03).
- The `release` and `dev` parameter profiles (sprint 03).
- Any geology.
