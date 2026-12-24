# Sprint 02 — Deterministic math kernel, indexed randomness and hash harness

**Milestone:** 1 · **Depends on:** 01 · **Unblocks:** 03, 04 · **Gate:** G1 (numerics) · **Status:** complete, closed 2026-12-24

## Goal

Planet-generating code has a math kernel built only from operations whose results are identical on every engine, and a harness that proves it by comparing hashes across runtimes and processors.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Math kernel | `src/core/math/` | Project-owned sine, cosine, tangent, arctangent, exponential, power, logarithm, cube root and length, each built from `+ - * / %`, comparisons, `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul`, `Math.fround` and integer operations with defined overflow |
| Kernel documentation | `src/core/math/README.md` | Argument reduction, polynomial degree and error bound for each function, the measured worst-case error against the host implementation, and the specification clause that makes `Math.sqrt` exact, with the engines verified by hash |
| Indexed randomness | `src/core/random/` | Pure function of (seed, generatorVersion, feature kind, stable owner ID, local index); no shared PRNG state; no dependence on call order |
| Reduction and sort rules | `src/core/math/reduce.ts`, `src/core/math/sort.ts` | Reductions run in fixed order; sorts use complete numeric tie-breaks and never locale-based comparison; tests prove the result does not depend on input order, on collection insertion order, or on the engine's sort |
| Canonical zero | `src/core/math/` | Every kernel function returns `+0` and never `-0`; the canonical encoder independently rejects NaN and negative zero (sprint 03) |
| Forbidden-operation lint rule | `tools/lint/forbidden-ops` (wired into `bun run lint`) | An allowlist of `Math` members: generation code may use only `sqrt`, `floor`, `abs`, `imul`, `fround` and the constants `E`, `LN2`, `LN10`, `LOG2E`, `LOG10E`, `PI`, `SQRT1_2`, `SQRT2`, and the rule fails on every other `Math` member, including ones no list names (`log2`, `log10`, `expm1`, `log1p`, `asinh`, `acosh`, `atanh`, `f16round`, `sumPrecise`) and any member a later ECMAScript edition adds. It also fires on each of `sin cos tan asin acos atan atan2 exp log pow ** cbrt hypot sinh cosh tanh random`, and on `round trunc ceil sign min max clz32`; and on order and environment sources: `for…in`, `Object.keys/values/entries` iterated without a subsequent total-order sort, `Map`/`Set` iterated in insertion order, comparator-less `sort`, `String.prototype.normalize` outside `src/core/seed.ts`, `localeCompare`, `toLocaleString`, the clock, `performance`, environment variables, core count and available memory — anywhere in `src/core` and generator sources |
| Lint rule self-test | `tests/numerics/lint-rule.test.ts` | One fixture per forbidden name is rejected, and an equivalent allowed implementation is accepted; the test fails if the rule stops firing on any single name. It also enumerates `Object.getOwnPropertyNames(Math)` at test time and fails on any function member that is neither allowlisted nor explicitly rejected, so a new specification member cannot arrive unnoticed |
| Kernel vectors | `tests/numerics/vectors.ts` | A short vector set covering every kernel function, including `-0`, `+0`, denormals, `±Infinity`, NaN, edge cases and large arguments |
| Cross-runtime hash harness | `tests/cross-runtime/` | Runs the vectors under Bun on x64 and ARM64, and in current desktop Chrome, Firefox and Safari, and compares hashes; promotes `research/engine-check.ts` into the suite, widened from its original arithmetic, `sqrt` and one project-owned sine to the whole allowed set — `fround`, `imul`, `floor`, `abs`, `%` on negative operands — and to the `-0`, NaN, denormal and extreme-argument cases |
| Startup self-test | `src/core/selftest.ts` | Hashes the short vector set, probes byte order, and returns pass or fail; the service and any client generation path call it before generating; a big-endian host fails |
| Kernel benchmark | `tests/numerics/bench.ts` | Reports throughput per kernel function on reference hardware |
| Decision record | `docs/decisions/0001-kernel-implementation.md` | Measured speed, and the decision: keep TypeScript, or move the kernel to WebAssembly for both service and client. Records the constraints on any faster path: WebAssembly without relaxed SIMD, native code only with fused multiply-add and fast-math disabled and all hashes matching, and one reference implementation rather than a variant alongside the TypeScript stage |

## Acceptance

- Kernel hashes match on every tested runtime and processor *(BUILD_PLAN 1)*.
- The lint rule rejects each forbidden operation by name, proven by a test that fails if the rule stops firing on any single name *(BUILD_PLAN 1)*.
- The lint rule rejects every `Math` member outside the allowlist, including members no list names, and a test enumerates `Math`'s own properties so a later specification addition fails the build.
- No kernel function returns `-0`, and the vectors cover `-0`, `+0`, denormals, `±Infinity`, NaN and extreme arguments.
- The kernel's speed is measured, and the WebAssembly decision is recorded now if TypeScript is too slow *(BUILD_PLAN 1)*.
- Indexed randomness produces the same value for the same index regardless of the order or count of calls, proven by a randomized-order test.
- Results do not depend on collection insertion order, only on the data.
- A runtime that fails the startup self-test, including on the byte-order probe, refuses to generate.

## Demo

`bun run demo:02` — one command from a clean checkout. It runs the startup self-test and shows that
a wrong golden hash and a big-endian host both refuse to generate; runs the cross-runtime harness
under Bun and under Node and compares the three rows; prints kernel values and checks the canonical
zero and the domain limits; and runs the forbidden-operation scanner over `src/core`, then shows it
still firing on a forbidden operation. It exits non-zero if anything disagrees.

## Completion record

Closed on 2026-12-24 in eleven commits, `e44c5fc` to `3f10251`, on `main`. The closing run is [CI run 51490158582](https://github.com/ggpwnkthx/generative-geology/actions/runs/51490158582): 15 jobs green, including `workspace (x64)` and `workspace (arm64)`, each running typecheck, lint, the numbers check, build, 232 tests and `bun run demo`. `cross-runtime browser (safari)` is skipped on push by design; the run that produced the Safari leg is [CI run 51489740591](https://github.com/ggpwnkthx/generative-geology/actions/runs/51489740591), in which all 16 jobs are green. `bun run demo:02` was also run from a fresh clone of `3f10251`, where typecheck, lint, the numbers check, build, 232 tests and the demo all pass.

### Deliverables

| Artifact | Evidence |
|---|---|
| Math kernel | `src/core/math/`: `sin`, `cos`, `tan`, `atan`, `atan2`, `exp`, `log`, `pow`, `cbrt`, `length` and `length3`, built from `+ - * /`, comparisons, integer operations, `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul` and `Math.fround`. `tests/numerics/kernel.test.ts` covers exact values, canonical zeros, the extremes and the published bounds |
| Kernel documentation | `src/core/math/README.md` gives the argument reduction, the polynomial degree, the stated error and the measured worst case for each function, the `Math.sqrt` specification clause with the ES2024 and ES2025 wording, and the engines verified by hash. `tests/numerics/error-bounds.ts` produces the measured column and `kernel.test.ts` asserts the stated one |
| Indexed randomness | `src/core/random/`: `randomWords`, `randomUnit` and `randomInt` over a pure 128-bit hash, keyed by (seed, generatorVersion, feature kind, stable owner ID, local index), with no shared state. `tests/determinism/random.test.ts` covers order independence, call-count independence, key validation and the unbiased bound |
| Reduction and sort rules | `src/core/math/reduce.ts` and `src/core/math/sort.ts`: `sumInIndexOrder`, `sumInTotalOrder`, `minInAnyOrder`, `maxInAnyOrder`, `compareNumbers`, `sortNumbers` and `sortByKeys`, with the project's own merge sort. `tests/determinism/reduce-sort.test.ts` proves results do not depend on input order and that a tie in `sortByKeys` throws |
| Canonical zero | `canonicalZero` ends every kernel function and both reductions; `kernel.test.ts` checks that no vector result is `-0` |
| Forbidden-operation lint rule | `tools/lint/forbidden-ops/`, registered in `eslint.config.js` for `src/core/**/*.ts` and `generators/**/*.ts`, so `bun run lint` enforces it. `bun run demo:02` scans `src/core` and finds nothing |
| Lint rule self-test | `tests/numerics/lint-rule.test.ts`: 90 tests, one per forbidden name plus the allowed equivalent of each, an enumeration of `Object.getOwnPropertyNames(Math)` at test time, and a check that the repository configuration enables the rule |
| Kernel vectors | `tests/numerics/vectors.ts` extends the core's short set with the reduction boundaries, the domain limits and the special cases; `kernel.test.ts` checks the set covers both zeros, denormals, both infinities, NaN and extreme arguments |
| Cross-runtime hash harness | `tests/cross-runtime/`: rows `seed-normalize` (unchanged at `1bf6c8be…`), `kernel-vectors` and `selftest`, hashed with a pure SHA-256 so the browser legs report the same rows; `engine-check.ts` promoted from `research/`; eight legs agree |
| Startup self-test | `src/core/selftest.ts` with golden hash `d7b79461…` and a byte-order probe; `runJob` refuses to generate when it fails and `/health` reports the result. `tests/numerics/selftest.test.ts` covers the wrong-hash and big-endian refusals |
| Kernel benchmark | `tests/numerics/bench.ts`, run on the reference host |
| Decision record | `docs/decisions/0001-kernel-implementation.md`: the measured throughput, the decision to keep the kernel in TypeScript, and the constraints on any later port |

### Acceptance

| Item | Evidence |
|---|---|
| Kernel hashes match on every tested runtime and processor | [CI run 51489740591](https://github.com/ggpwnkthx/generative-geology/actions/runs/51489740591): the three rows agree on Bun 1.5.0 and Node 24.22.3 on x64 and ARM64, and on Chromium 161.0.8219.4, Firefox 162.0.1, WebKit 27.2 and Safari 27.2; `cross-runtime (compare)` is green |
| The lint rule rejects each forbidden operation by name, proven by a test that fails if the rule stops firing on any single name | `tests/numerics/lint-rule.test.ts`, one test per name |
| The lint rule rejects every `Math` member outside the allowlist, including members no list names, and a test enumerates `Math`'s own properties so a later specification addition fails the build | the same file: the enumeration test and the `f16round` case |
| No kernel function returns `-0`, and the vectors cover `-0`, `+0`, denormals, `±Infinity`, NaN and extreme arguments | `tests/numerics/kernel.test.ts` |
| The kernel's speed is measured, and the WebAssembly decision is recorded now if TypeScript is too slow | `tests/numerics/bench.ts` and decision record 0001: 1.2× to 4.1× the host function, worst case `cbrt` at 86 ns, and the decision to stay in TypeScript |
| Indexed randomness produces the same value for the same index regardless of the order or count of calls | `tests/determinism/random.test.ts` |
| Results do not depend on collection insertion order, only on the data | `tests/determinism/reduce-sort.test.ts` |
| A runtime that fails the startup self-test, including on the byte-order probe, refuses to generate | `tests/numerics/selftest.test.ts`, and the demo |

### Carried forward

- **The ARM64 runner's hardware is still unrecorded.** The kernel rows agree on `ubuntu-24.04-arm`, but nobody has written down that runner's CPU or memory.
- **The Safari leg is weekly and on demand, not per push.** A Safari regression is therefore found within a week rather than on the commit that causes it.
- **`macos-14` cannot be used here.** It asks for an arm64 runner configuration this repository cannot use, and the job is cancelled before it reaches a runner; the leg runs on `macos-15-intel` instead.
- **The browsers do not run on the development host.** Chromium does; Firefox and WebKit need GTK libraries the container lacks and cannot install, so those legs are CI-only.
- **Chromium stands in for desktop Chrome** in the confirmed `Runtimes tested` row, and Playwright's WebKit is an additional engine rather than a stand-in for Safari. Both substitutions are recorded in `docs/numbers.md`.
- **Golden hashes.** `SELFTEST_HASH` in `src/core/selftest.ts` and the `kernel-vectors` row change when, and only when, kernel output changes on purpose; a change is recorded with its reason.
- **The lint rule is syntactic.** It cannot see through a helper that returns a `Map`; the order-independence tests in `tests/determinism` cover what it cannot.
- **The trigonometric domain is bounded.** `sin`, `cos` and `tan` return NaN above 2^53 rather than a plausible wrong number.
- **Playwright 1.66.1 is pinned as a development dependency of `tests`**; its browsers come from `bunx playwright install --with-deps`.
- **`tests/tsconfig.json` sets `allowJs`**, because the lint-rule self-test imports the repository's `eslint.config.js`.
- **G1 is decided, not settled for good.** The milestone 2 timing spike (sprint 05) and the refinement inner loops (sprint 16) reopen it if the per-sample budget is missed.

## Numbers

- Confirms: `Runtimes tested`. Confirmed by [CI run 51489740591](https://github.com/ggpwnkthx/generative-geology/actions/runs/51489740591): the kernel rows agree on eight legs —
  Bun 1.5.0 and Node 24.22.3 on x64 and ARM64, and Chromium 161.0.8219.4, Firefox 162.0.1, WebKit
  27.2 and Safari 27.2 on x64. Chromium stands in for desktop Chrome, and real Safari ran once
  through `safaridriver` on `macos-15-intel`. See `docs/reference-hardware.md`.

## Out of scope

- WebAssembly or native ports beyond the decision; if chosen, the port itself is scheduled where it is first needed and must reproduce every golden hash.
- Encoding and hashing of products (sprint 03).
