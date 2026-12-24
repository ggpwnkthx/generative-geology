# The deterministic math kernel

Every function here is built from operations whose result is exactly specified: `+ - * / %`,
comparisons, integer operations with defined overflow, `Math.sqrt`, `Math.floor`, `Math.abs`,
`Math.imul` and `Math.fround`. The host's `Math.sin`, `Math.exp`, `Math.pow` and the rest are
implementation-approximated, so two engines may disagree in the last bits — the disagreement
`tests/cross-runtime/engine-check.ts` measures — and the lint rule in `tools/lint/forbidden-ops`
rejects them in generation code.

Accuracy here is stated, not perfect. What the kernel promises is that the same argument gives the
same bits on every engine; what it publishes is how far those bits can be from the true value.

## What each function does

| Function | Argument reduction | Approximation | Stated error | Measured worst case |
|---|---|---|---|---|
| `sin`, `cos` | `x - k·π/2` with `k` the nearest integer, so `\|r\| ≤ π/4`; π/2 is three pieces of at most 33 significant bits, and the products are subtracted through an error-free `twoSum` | degree-13 odd and degree-12 even polynomials (fdlibm kernel coefficients) | 4e-15 absolute for `\|x\| ≤ 2^53` | 2.2e-16 at `\|x\| ≤ 1e6`, 7.8e-16 at `\|x\| ≤ 2^53` |
| `tan` | the same reduction, then a ratio of the two kernel polynomials | quotient, so a pole gives `±Infinity` exactly | 1e-15 relative where `\|tan\|` is bounded | 4.7e-16 relative at `\|x\| ≤ 1` |
| `atan` | fold by `1/x` above 1, by the π/4 identity above `tan(π/8)`, by the π/8 identity above `tan(π/16)`; leaves `\|x\| ≤ 0.199` | alternating series to `x^27` | 1e-15 absolute | 2.2e-16 absolute |
| `atan2` | quadrant logic over `atan(\|y\|/\|x\|)` | — | 2e-15 absolute | 4.4e-16 absolute |
| `exp` | `x - k·ln2` with `k` the nearest integer; ln2 is two 33-bit pieces | degree-13 Taylor polynomial on `\|r\| ≤ 0.347` | 1e-15 relative | 2.2e-16 relative |
| `log` | exact split `x = m·2^e`, then `m` folded into `[1/√2, √2]` and `s = (m-1)/(m+1)` | `2s(1 + s²/3 + … + s^22/23)` | 1e-15 relative | 1.7e-16 relative |
| `pow` | a small integer exponent is raised by binary exponentiation; everything else is `exp(y·log(x))` | — | 1e-14 relative | 4.2e-15 relative |
| `cbrt` | exact split `x = m·2^e` with `e` rounded down to a multiple of three | six Newton iterations from a linear first guess | 1e-15 relative | 2.2e-16 relative |
| `length`, `length3` | components scaled by a power of two away from overflow and underflow, then `Math.sqrt` | — | 1e-15 relative | 2.2e-16 relative |

The measured column comes from `bun tests/numerics/error-bounds.ts` (300,000 samples per row,
against the host implementation on the reference machine). `tests/numerics/kernel.test.ts`
asserts the stated column over a smaller sample, so a regression that widens an error past what
this file publishes fails the build.

## The specification clause behind `Math.sqrt`

`Math.sqrt` is on the allowlist because the specification requires the exact result, not because
the engines happen to agree. The text was read on 2026-12-24:

- **ECMAScript 2025, §21.3.2.33 `Math.sqrt ( x )`:** "Return 𝔽(the square root of ℝ(n))."
- **ECMAScript 2024, §21.3.2.32:** "Return an implementation-approximated Number value representing
  the result of the square root of ℝ(n)."
- **The current draft (ECMAScript 2027, © 2026) carries the 2025 wording.**

So the exactness is a specification requirement from ES2025 onwards, and the engines this project
runs on implement it: the widened engine check agrees on `Math.sqrt` over finite and extreme
arguments, including the NaN counts, on Bun 1.5.0 and Node 24.22.3, on x64 and ARM64. The
cross-runtime harness additionally hashes the kernel — and therefore `Math.sqrt` inside it — on
Chromium 161.0.8219.4.

## Domain limits, and where the kernel says no

- **`sin`, `cos` and `tan` are defined for `|x| ≤ 2^53` (9.007e15).** Above that the quadrant count
  is no longer an exact integer, so no reduction can be trusted, and the kernel returns NaN rather
  than a finite number that merely looks like a sine. A NaN is rejected by the canonical encoder,
  so the failure is loud; a wrong sine would not be.
- **`exp` returns `Infinity` above 709.78 and `+0` below -745.13**, rather than wrapping around.
- **`log` returns `-Infinity` at 0 and NaN below it**, and `pow` returns NaN for a negative base
  with a fractional exponent.
- **Both zeros are treated as `+0`.** `sin(-0)`, `atan(-0)`, `cbrt(-0)` and the reductions all
  return `+0`, and `atan2(0, -1)` is π whether the zero arrived as `+0` or `-0`. The host
  distinguishes them; the canonical-zero rule does not, and `README.md` in the repository root
  records that a planet's bytes must not depend on the sign of a zero.

## Order and reduction rules

`reduce.ts` and `sort.ts` exist because a worker pool makes arrival order scheduling-dependent:

- `sumInIndexOrder` sums in ascending index order and is the reduction to use when the array is
  itself produced in a fixed order.
- `sumInTotalOrder` sorts first, so the result depends only on the multiset of values — the
  reduction to use when the inputs have no order.
- `minInAnyOrder` and `maxInAnyOrder` are order-independent by construction, and a NaN poisons
  them rather than being skipped.
- `compareNumbers` is a total order: `-0 < +0`, and NaN sorts last and compares equal to itself.
- `sortNumbers` and `sortByKeys` use their own merge sort, so no engine's sort is anywhere near a
  hashed result. `sortByKeys` **throws** when two items have equal keys: a tie left to the sort's
  stability would make the output depend on arrival order.

## What this directory must not contain

The lint rule covers `src/core` and every generator bundle source. It rejects every `Math` member
outside the allowlist, the `**` operator, and the sources of order and environment: `for…in`,
`Object.keys`/`values`/`entries` outside a total-order sort, `Map` and `Set` iteration, a `sort()`
without a comparator, `normalize` outside `src/core/seed.ts`, `localeCompare`, `toLocaleString`,
the clock, `performance`, environment variables, core count and available memory.

## Files

| File | What it holds |
|---|---|
| `index.ts` | The package entry point |
| `canonical.ts` | `canonicalZero`, the `+0` rule every function ends with |
| `scale.ts` | Powers of two in fixed steps; `decompose` for `log` and `cbrt` |
| `trig.ts` | `sin`, `cos`, `tan`, `atan`, `atan2` and the quadrant reduction |
| `exponential.ts` | `exp`, `log`, `pow` |
| `roots.ts` | `cbrt`, `length`, `length3` |
| `reduce.ts` | Fixed-order and total-order reductions |
| `sort.ts` | The total order and the merge sort |
| `vectors.ts` | The short vector set the startup self-test hashes |
