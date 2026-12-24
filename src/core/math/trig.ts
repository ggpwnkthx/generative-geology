// Trigonometric kernel: sine, cosine, tangent, arctangent and the two-argument arctangent.
//
// `Math.sin` and its relatives are implementation-approximated (BUILD_PLAN.md, "Numeric policy"),
// so two engines may disagree in the last bits — which is exactly the disagreement the engine
// check measured. These functions are built from `+ - * /`, comparisons, `Math.floor` and
// `Math.abs` only, so every step is exactly specified and the result is the same on every engine.
//
// Accuracy is stated, not perfect: see README.md for the argument reduction, the polynomial
// degrees and the measured worst-case error against the host implementation.
import {canonicalZero} from './canonical.ts';
import {scaleByPowerOfTwo} from './scale.ts';

/** 2/π, used to choose the quadrant. */
const INV_PIO2 = 0.6366197723675814;

/**
 * π/2 as three pieces of at most 33 significant bits each: A + B + C = π/2 to about 2^-104.
 *
 * The split is what makes the reduction exact. A product of a 20-bit integer chunk with a 33-bit
 * constant needs at most 53 significant bits, so it is representable and the subtraction that
 * follows loses nothing that matters.
 */
const PIO2_A = 1.5707963267341256;
const PIO2_B = 6.077100506303966e-11;
const PIO2_C = 2.0222662487111665e-21;

/** 2^20: the chunk size the large-argument reduction splits the quadrant count into. */
const CHUNK = 1048576;

/**
 * The quadrant count below which `k * PIO2_A` is exact, so the plain three-piece subtraction is
 * enough. 2^20 keeps that product at 51 significant bits or fewer; above it the digit path takes
 * over.
 */
const MEDIUM_LIMIT = 1048576;

/**
 * The largest argument the reduction is defined for: 2^53.
 *
 * Below it the quadrant count `k` is an exact integer and the reduction loses nothing that
 * matters. Above it `k` stops being an integer, so no reduction can be trusted, and the kernel
 * returns NaN rather than a finite number that merely looks like a sine. Generation code works in
 * radians on a planet, so no real argument comes anywhere near this.
 */
const ARGUMENT_LIMIT = 9007199254740992;

/** Digit steps the large path takes. A count below 2^53 needs three; the fourth is a margin. */
const LARGE_PATH_DIGITS = 4;

const S1 = -1.66666666666666324348e-01;
const S2 = 8.33333333332248946124e-03;
const S3 = -1.98412698298579493134e-04;
const S4 = 2.75573137070700676789e-06;
const S5 = -2.50507602534068634195e-08;
const S6 = 1.58969099521155010221e-10;

const C1 = 4.16666666666666019037e-02;
const C2 = -1.38888888888741095749e-03;
const C3 = 2.48015872894767294178e-05;
const C4 = -2.75573143513906633035e-07;
const C5 = 2.08757232129817482790e-09;
const C6 = -1.13596475577881948265e-11;

const PI_2 = 1.5707963267948966;
const PI_4 = 0.7853981633974483;
const PI_8 = 0.39269908169872414;

/** tan(π/8) and tan(π/16): the two steps the arctangent reduction uses. */
const TAN_PI_8 = 0.41421356237309503;
const TAN_PI_16 = 0.198912367379658;

/** 1/3, 1/5, … 1/27: the coefficients of the arctangent series, alternating in sign. */
const ATAN_1 = 0.3333333333333333;
const ATAN_3 = 0.2;
const ATAN_5 = 0.14285714285714285;
const ATAN_7 = 0.1111111111111111;
const ATAN_9 = 0.09090909090909091;
const ATAN_11 = 0.07692307692307693;
const ATAN_13 = 0.06666666666666667;
const ATAN_15 = 0.058823529411764705;
const ATAN_17 = 0.05263157894736842;
const ATAN_19 = 0.047619047619047616;
const ATAN_21 = 0.043478260869565216;
const ATAN_23 = 0.04;
const ATAN_25 = 0.037037037037037035;

type Reduced = {k: number; r: number};

type Sum = {sum: number; error: number};

/**
 * The error-free sum of two doubles: `sum + error` is exactly `a + b`.
 *
 * This is Knuth's TwoSum. It needs no ordering of the operands and no extended precision, only
 * that the compiler does not reassociate floating-point arithmetic — which is exactly the
 * guarantee the numeric policy gives by forbidding fast-math and fused multiply-add in any native
 * port of the kernel.
 */
function twoSum(a: number, b: number): Sum {
  const sum = a + b;
  const bVirtual = sum - a;
  const error = a - (sum - bVirtual) + (b - bVirtual);
  return {sum, error};
}

/**
 * Returns `x - k * π/2` accurately, for an integer `k` of any size below 2^53.
 *
 * Below `MEDIUM_LIMIT` quadrants the two-piece subtraction is exact. Above it, `|k|` is taken
 * apart into 20-bit digits so that every product with a 33-bit piece of π/2 is representable, and
 * the products are subtracted through `twoSum`, which keeps the running error instead of letting
 * a subtraction of two numbers near 1e15 lose four digits. The result is exact to the truncation
 * of the π/2 constant itself, about 2^-104.
 */
function subtractQuadrants(x: number, k: number): number {
  if (k === 0) return x;
  if (Math.abs(k) < MEDIUM_LIMIT) {
    // k * PIO2_A is exact here, and the other two products are far too small for their rounding
    // to matter. All three pieces are needed: dropping PIO2_C would leave an error of k * 2e-21,
    // which is already 1.3e-15 at a million quadrants.
    return x - k * PIO2_A - k * PIO2_B - k * PIO2_C;
  }
  // The digits are taken from |k| so that the extraction converges: with a negative `rest`,
  // `Math.floor(rest / CHUNK)` never reaches zero. The sign is applied to the products instead.
  let rest = Math.abs(k);
  let sum = x;
  let carried = 0;
  const sign = k < 0 ? 1 : -1;
  for (let i = 0; i < LARGE_PATH_DIGITS && rest !== 0; i++) {
    const digit = rest - Math.floor(rest / CHUNK) * CHUNK;
    rest = Math.floor(rest / CHUNK);
    const shift = scaleByPowerOfTwo(1, 20 * i);
    const steps = [digit * PIO2_A * shift, digit * PIO2_B * shift, digit * PIO2_C * shift];
    for (let j = 0; j < steps.length; j++) {
      const step = twoSum(sum, sign * steps[j]!);
      sum = step.sum;
      carried += step.error;
    }
  }
  return sum + carried;
}

/**
 * Returns `x - k * π/2` with `k` the integer nearest to `x / (π/2)`, so `r` lies in [-π/4, π/4].
 *
 * The quadrant count is first estimated from a rounded 2/π, which is off by up to two for an
 * argument near 2^53; the estimate is then corrected from the reduced argument itself, where the
 * same rounding is harmless because the argument is already small. The kernel polynomials are only
 * accurate on [-π/4, π/4], so this correction is what keeps the large-argument case honest rather
 * than merely deterministic.
 */
function reduce(x: number): Reduced {
  const estimate = Math.floor(x * INV_PIO2 + 0.5);
  const first = subtractQuadrants(x, estimate);
  const correction = Math.floor(first * INV_PIO2 + 0.5);
  if (correction === 0) return {k: estimate, r: first};
  return {k: estimate + correction, r: subtractQuadrants(first, correction)};
}

/** True when the argument is outside the range the reduction is defined for. */
function outOfRange(x: number): boolean {
  return x !== x || x === Infinity || x === -Infinity || Math.abs(x) > ARGUMENT_LIMIT;
}

/** sin(r) for |r| ≤ π/4: a degree-13 odd polynomial, the fdlibm kernel coefficients. */
function sinKernel(r: number): number {
  const z = r * r;
  return r + r * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))));
}

/** cos(r) for |r| ≤ π/4: a degree-12 even polynomial, the fdlibm kernel coefficients. */
function cosKernel(r: number): number {
  const z = r * r;
  return 1 - 0.5 * z + z * z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
}

/** The quadrant of `k` as 0, 1, 2 or 3. `%` on doubles is exactly specified, so this is stable. */
function quadrant(k: number): number {
  return ((k % 4) + 4) % 4;
}

/** Sine of an angle in radians. NaN, ±Infinity and |x| > 2^53 give NaN; both zeros give `+0`. */
export function sin(x: number): number {
  if (outOfRange(x)) return NaN;
  const {k, r} = reduce(x);
  const q = quadrant(k);
  const value = q === 0 ? sinKernel(r) : q === 1 ? cosKernel(r) : q === 2 ? -sinKernel(r) : -cosKernel(r);
  return canonicalZero(value);
}

/** Cosine of an angle in radians. NaN, ±Infinity and |x| > 2^53 give NaN. */
export function cos(x: number): number {
  if (outOfRange(x)) return NaN;
  const {k, r} = reduce(x);
  const q = quadrant(k);
  const value = q === 0 ? cosKernel(r) : q === 1 ? -sinKernel(r) : q === 2 ? -cosKernel(r) : sinKernel(r);
  return canonicalZero(value);
}

/**
 * Tangent of an angle in radians.
 *
 * The reduced argument is turned into a ratio of the two kernel polynomials rather than a tangent
 * polynomial, so a pole gives `±Infinity` exactly as a division by zero does, and never a finite
 * number that merely looks large. NaN, ±Infinity and |x| > 2^53 give NaN.
 */
export function tan(x: number): number {
  if (outOfRange(x)) return NaN;
  const {k, r} = reduce(x);
  const q = quadrant(k);
  const s = sinKernel(r);
  const c = cosKernel(r);
  const value = q % 2 === 0 ? s / c : -c / s;
  return canonicalZero(value);
}

/**
 * Arctangent, in radians, in [-π/2, π/2].
 *
 * The argument is folded three times — above 1 by reciprocation, above tan(π/8) by the π/4
 * identity, and above tan(π/16) by the π/8 identity — which leaves |x| ≤ 0.199, where the
 * alternating series up to x^27 is accurate to about 1e-18. The reciprocal step subtracts rather
 * than adds, so the fold carries a direction: `atan(x) = π/2 - atan(1/x)` for x > 1.
 */
export function atan(x: number): number {
  if (x !== x) return NaN;
  if (x === Infinity) return PI_2;
  if (x === -Infinity) return -PI_2;
  const negative = x < 0;
  let value = Math.abs(x);
  let base = 0;
  // +1 while the remaining series is added, -1 while it is subtracted.
  let direction = 1;
  if (value > 1) {
    value = 1 / value;
    base = PI_2;
    direction = -1;
  }
  if (value > TAN_PI_8) {
    value = (value - 1) / (value + 1);
    base += direction * PI_4;
  }
  if (Math.abs(value) > TAN_PI_16) {
    // atan(v) = atan(t) + atan((v - t) / (1 + t v)), with t the nearer of ±tan(π/8).
    const t = value < 0 ? -TAN_PI_8 : TAN_PI_8;
    value = (value - t) / (1 + t * value);
    base += direction * (t < 0 ? -PI_8 : PI_8);
  }
  const z = value * value;
  const series =
    1 +
    z *
      (-ATAN_1 +
        z *
          (ATAN_3 +
            z *
              (-ATAN_5 +
                z *
                  (ATAN_7 +
                    z *
                      (-ATAN_9 +
                        z *
                          (ATAN_11 +
                            z *
                              (-ATAN_13 +
                                z *
                                  (ATAN_15 +
                                    z *
                                      (-ATAN_17 +
                                        z * (ATAN_19 + z * (-ATAN_21 + z * (ATAN_23 - z * ATAN_25))))))))))));
  const result = base + direction * value * series;
  return canonicalZero(negative ? -result : result);
}

/**
 * The angle of the point (x, y), in radians, in [-π, π].
 *
 * Both zeros are treated as `+0`, following the canonical-zero rule: `atan2(0, -1)` is π whether
 * the zero came in as `+0` or `-0`. That is a deliberate departure from the host function, which
 * distinguishes them, and it is recorded in README.md.
 */
export function atan2(y: number, x: number): number {
  if (y !== y || x !== x) return NaN;
  if (y === 0) return canonicalZero(x < 0 ? PI_2 + PI_2 : 0);
  if (x === 0) return y > 0 ? PI_2 : -PI_2;
  const magnitude = atan(Math.abs(y) / Math.abs(x));
  const value = x > 0 ? magnitude : PI_2 + PI_2 - magnitude;
  return canonicalZero(y > 0 ? value : -value);
}
