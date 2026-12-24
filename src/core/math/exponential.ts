// Exponential and logarithmic kernel: exp, log and pow.
//
// As with the trigonometric functions, `Math.exp`, `Math.log` and `Math.pow` are
// implementation-approximated and therefore forbidden in generation code. These are built from
// `+ - * /`, comparisons, `Math.floor` and `Math.abs`, plus the exactly specified `Math.sqrt`
// where a square root is needed; README.md states the accuracy each one is measured at.
import {canonicalZero} from './canonical.ts';
import {decompose, scaleByPowerOfTwo} from './scale.ts';

/** 1/ln2, used to choose the binary exponent. */
const LOG2E = 1.4426950408889634;

/**
 * ln2 as two pieces of at most 33 significant bits each. A + B = ln2 to about 2^-69, and
 * `exponent * A` stays exact for every exponent a double can have.
 */
const LN2_A = 0.6931471804855391;
const LN2_B = 7.440617109802979e-11;

/** exp overflows above this argument and underflows to zero below the second. */
const EXP_MAX = 709.782712893384;
const EXP_MIN = -745.1332191019412;

const SQRT2 = 1.4142135623730951;

/** 1/2!, 1/3!, … 1/13!: the coefficients of the exponential series. */
const E2 = 0.5;
const E3 = 0.16666666666666666;
const E4 = 0.041666666666666664;
const E5 = 0.008333333333333333;
const E6 = 0.001388888888888889;
const E7 = 0.0001984126984126984;
const E8 = 2.48015873015873e-05;
const E9 = 2.7557319223985893e-06;
const E10 = 2.755731922398589e-07;
const E11 = 2.505210838544172e-08;
const E12 = 2.08767569878681e-09;
const E13 = 1.6059043836821613e-10;

/** 1/3, 1/5, … 1/23: the coefficients of the atanh series that `log` sums. */
const L3 = 0.3333333333333333;
const L5 = 0.2;
const L7 = 0.14285714285714285;
const L9 = 0.1111111111111111;
const L11 = 0.09090909090909091;
const L13 = 0.07692307692307693;
const L15 = 0.06666666666666667;
const L17 = 0.058823529411764705;
const L19 = 0.05263157894736842;
const L21 = 0.047619047619047616;
const L23 = 0.043478260869565216;

/**
 * e^x.
 *
 * The argument is reduced by the nearest multiple of ln2, which leaves |r| ≤ 0.347, and exp(r) is
 * a degree-13 Taylor polynomial there — the first term it drops is r^14/14! ≈ 4e-18. The result
 * is scaled back by 2^k in fixed steps. Out-of-range arguments return `Infinity` or `+0` directly,
 * so an overflow is never a wrapped-around finite number.
 */
export function exp(x: number): number {
  if (x !== x) return NaN;
  if (x > EXP_MAX) return Infinity;
  if (x < EXP_MIN) return 0;
  const k = Math.floor(x * LOG2E + 0.5);
  const r = x - k * LN2_A - k * LN2_B;
  const series =
    1 +
    r *
      (1 +
        r *
          (E2 +
            r *
              (E3 +
                r *
                  (E4 +
                    r *
                      (E5 +
                        r * (E6 + r * (E7 + r * (E8 + r * (E9 + r * (E10 + r * (E11 + r * (E12 + r * E13))))))))))));
  return canonicalZero(scaleByPowerOfTwo(series, k));
}

/**
 * The natural logarithm.
 *
 * `x` is split into `mantissa * 2^exponent` exactly, the mantissa is folded into [1/√2, √2] so
 * that `s = (m - 1)/(m + 1)` satisfies |s| ≤ 0.172, and `log(m) = 2s(1 + s²/3 + s⁴/5 + …)` is
 * summed to s^23 — the first dropped term is below 1e-18.
 */
export function log(x: number): number {
  if (x !== x) return NaN;
  if (x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  const {mantissa, exponent} = decompose(x);
  let m = mantissa;
  let e = exponent;
  if (m > SQRT2) {
    m *= 0.5;
    e += 1;
  }
  const s = (m - 1) / (m + 1);
  const z = s * s;
  const series =
    1 +
    z * (L3 + z * (L5 + z * (L7 + z * (L9 + z * (L11 + z * (L13 + z * (L15 + z * (L17 + z * (L19 + z * (L21 + z * L23))))))))));
  return canonicalZero(e * LN2_A + (2 * s * series + e * LN2_B));
}

/** Integer exponents up to this size are raised by repeated multiplication, not by exp and log. */
const MAX_INTEGER_EXPONENT = 1024;

/**
 * x^y.
 *
 * A small integer exponent is raised by repeated multiplication, which is both more accurate and
 * cheaper than `exp(y * log(x))` — `pow(2, 10)` is exactly 1024 rather than 1023.9999999999998.
 * Everything else goes through `exp(y * log(x))`, whose accuracy is that of the two halves
 * combined, about 2e-15 relative. A negative base needs an integer exponent, because a fractional
 * power of a negative number is not real.
 */
export function pow(x: number, y: number): number {
  // The two cases where the exponent decides the answer on its own come first, so that a NaN base
  // cannot turn `pow(NaN, 0)` into NaN: the host returns 1 there, and so does this.
  if (y !== y) return x === 1 ? 1 : NaN;
  if (y === 0) return 1;
  if (x !== x) return NaN;
  if (x === 1) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  const negativeBase = x < 0;
  const integral = y === Math.floor(y);
  if (negativeBase && !integral) return NaN;
  const small = integral && Math.abs(y) <= MAX_INTEGER_EXPONENT;
  // The repeated-multiplication path raises to |y| and inverts afterwards; the exp and log path
  // already carries the sign of y.
  let value = small ? raiseToInteger(Math.abs(x), Math.abs(y)) : exp(y * log(Math.abs(x)));
  if (negativeBase && y % 2 !== 0) value = -value;
  if (small && y < 0) value = 1 / value;
  return canonicalZero(value);
}

/** `base^exponent` for a non-negative integer exponent, by binary exponentiation. */
function raiseToInteger(base: number, exponent: number): number {
  let result = 1;
  let factor = base;
  let remaining = exponent;
  while (remaining >= 1) {
    if (remaining % 2 === 1) result *= factor;
    remaining = Math.floor(remaining / 2);
    if (remaining >= 1) factor *= factor;
  }
  return result;
}
