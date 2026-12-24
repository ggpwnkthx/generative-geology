# 0001 — Kernel implementation: TypeScript, not WebAssembly

**Date:** 2026-12-24 · **Sprint:** 02 · **Gate:** G1 (numerics) · **Status:** decided

## Question

The kernel must be built from operations whose results are identical on every engine. The numeric
policy allows that kernel to be TypeScript, WebAssembly without relaxed SIMD, or native code with
fused multiply-add and fast-math disabled. G1 asks whether the TypeScript kernel is fast enough,
or whether the kernel moves to WebAssembly for both the service and the client now.

## Measurement

`bun tests/numerics/bench.ts` on the reference host (AMD Ryzen 7 5800X, Bun 1.5.0, x86_64),
2,000,000 iterations per function, arguments in [-2, 2]. The host column is the engine's own
approximation, which is what the kernel exists to replace.

| Function | Kernel ns/op | Host ns/op | Kernel ÷ host |
|---|---|---|---|
| `sin` | 24.1 | 12.5 | 1.93 |
| `cos` | 20.8 | 15.7 | 1.32 |
| `tan` | 23.9 | 20.5 | 1.16 |
| `atan` | 30.9 | 19.4 | 1.59 |
| `atan2` | 47.6 | 37.8 | 1.26 |
| `exp` | 36.0 | 11.4 | 3.17 |
| `log` | 47.2 | 11.9 | 3.95 |
| `pow` | 81.3 | 22.1 | 3.67 |
| `cbrt` | 85.9 | 20.9 | 4.11 |
| `length` | 30.6 | 24.7 | 1.24 |
| `length3` | 28.9 | 19.4 | 1.49 |

The kernel costs between 1.2 and 4.1 times the host function. The worst case is `cbrt`, at 86 ns:
six Newton iterations and an exact exponent split. Every other function is under 50 ns except
`pow`, which is `exp(y·log(x))` for a fractional exponent.

For scale: the tightest per-sample budget in the plan is a drainage-domain refinement job, about
18 µs per sample (`docs/numbers.md`, derived constraints). Even a generator that called `cbrt` once
per sample would spend 0.5% of that budget on it, and a realistic per-sample kernel cost — a
handful of `sin`/`cos` calls for the projection, a `length` or two, a `log` — is well under a
microsecond.

## Decision

**The kernel stays in TypeScript.** No WebAssembly port is scheduled, and no native path is
scheduled either.

The measurement does not show a speed problem, and the plan's own risk table routes a speed problem
that appears later — in the milestone 2 timing spike, or in the refinement inner loops — to a
WebAssembly core *before* the contract freeze, with the same reference implementation replacing
the TypeScript stage in both service and client rather than coexisting as a variant. Nothing here
forecloses that; this record only says that nothing measured so far calls for it now.

## Constraints on any faster path, if one is taken later

- **One reference implementation.** A port must reproduce every golden hash and replace the
  TypeScript stage in both places, not run alongside it. A variant is a second kernel to keep in
  step, and the planet's bytes would depend on which one ran.
- **WebAssembly without relaxed SIMD**, with NaN bit patterns normalized.
- **Native code only with fused multiply-add and fast-math disabled**, and with all hashes
  matching. The kernel's large-argument reduction depends on `twoSum` being error-free; a compiler
  that reassociates floating-point arithmetic would silently change results for arguments above
  about a million quadrants.
- **The golden hashes move with the port, deliberately.** `SELFTEST_HASH` in `src/core/selftest.ts`
  and the `kernel-vectors` row of the cross-runtime harness are the evidence that a port is
  equivalent; a port that cannot reproduce them is not a port, it is a new generatorVersion.

## What would reopen this

- The milestone 2 timing spike (sprint 05) measuring the refinement inner loops with this kernel
  and missing the 500 ms per-job budget.
- A per-sample kernel cost in real generation code that is a material share of the 18 µs budget.
  That is measured in sprints 05 and 16, not guessed here.
