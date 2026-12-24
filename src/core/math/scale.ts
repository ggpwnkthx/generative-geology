// Powers of two, applied in fixed steps.
//
// Two places in the kernel multiply a value by 2^k: `exp` scales its polynomial result up to the
// argument's binary exponent, and `cbrt` and `length` undo the scaling they applied to stay away
// from overflow and underflow. Both need the scaling to be exact and to depend on nothing but the
// arguments, so the factors are built here by doubling rather than written as decimal literals —
// a literal that rounded to the wrong neighbour would be a silent, permanent error in every
// planet — and applied in a fixed descending order of step sizes.
//
// Everything here uses `*`, `/` and comparisons only.

/** Step sizes, largest first. 64 + 32 + 16 + 8 + 4 + 2 + 1 covers every exponent below 2^7 steps. */
const STEP_EXPONENTS: readonly number[] = [64, 32, 16, 8, 4, 2, 1];

function powerOfTwo(exponent: number): number {
  let value = 1;
  for (let i = 0; i < exponent; i++) value *= 2;
  return value;
}

/** 2^64, 2^32, … 2^1. Each is exact: doubling never leaves the powers of two. */
const STEP_UP: readonly number[] = STEP_EXPONENTS.map(powerOfTwo);

/** The same steps downwards. Halving a power of two is exact too. */
const STEP_DOWN: readonly number[] = STEP_UP.map(value => 1 / value);

/** 2^128, used to lift a subnormal or tiny value into the normal range in a few steps. */
const TWO_128 = powerOfTwo(128);

/**
 * Returns `value * 2^exponent` for an integer `exponent`, positive or negative.
 *
 * The steps are applied largest first, so an exponent of 1024 costs sixteen multiplications
 * rather than a thousand. Overflow and underflow behave as they do for any double: the result is
 * `±Infinity` or `±0` when the true value is out of range, and the caller canonicalizes a zero.
 */
export function scaleByPowerOfTwo(value: number, exponent: number): number {
  let result = value;
  let remaining = exponent;
  for (let i = 0; i < STEP_EXPONENTS.length; i++) {
    const step = STEP_EXPONENTS[i]!;
    const up = STEP_UP[i]!;
    const down = STEP_DOWN[i]!;
    while (remaining >= step) {
      result *= up;
      remaining -= step;
    }
    while (remaining <= -step) {
      result *= down;
      remaining += step;
    }
  }
  return result;
}

/**
 * Splits a positive finite `value` into `mantissa * 2^exponent` with `mantissa` in [1, 2).
 *
 * `log` needs the binary exponent to write `log(x) = exponent * ln2 + log(mantissa)`, and `cbrt`
 * needs it to make the exponent a multiple of three. Both are exact here: multiplying and dividing
 * by a power of two changes only the exponent field, so no bit of the mantissa is ever rounded.
 * A value below 1 is lifted by 2^128 at a time — at most nine steps for the smallest subnormal —
 * and then brought back down into [1, 2) by the same descending steps as `scaleByPowerOfTwo`.
 */
export function decompose(value: number): {mantissa: number; exponent: number} {
  let mantissa = value;
  let exponent = 0;
  while (mantissa < 1) {
    mantissa *= TWO_128;
    exponent -= 128;
  }
  for (let i = 0; i < STEP_EXPONENTS.length; i++) {
    const step = STEP_EXPONENTS[i]!;
    const up = STEP_UP[i]!;
    const down = STEP_DOWN[i]!;
    while (mantissa >= up) {
      mantissa *= down;
      exponent += step;
    }
  }
  return {mantissa, exponent};
}
