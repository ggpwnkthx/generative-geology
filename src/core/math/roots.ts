// Root and length kernel: the cube root and the Euclidean length of two and three components.
//
// `Math.cbrt` and `Math.hypot` are implementation-approximated, and `Math.hypot` is also forbidden
// by name because it takes a variable number of arguments and reduces them in an unspecified
// order. These versions are built from `+ - * /`, comparisons, `Math.floor`, `Math.abs` and the
// exactly specified `Math.sqrt`.
import {canonicalZero} from './canonical.ts';
import {decompose, scaleByPowerOfTwo} from './scale.ts';

/** 2^64 and 2^-64: the step `length` moves its inputs by, away from overflow and underflow. */
const UP = 18446744073709551616;
const DOWN = 1 / 18446744073709551616;

/** Above this the squares overflow; below the second they underflow to zero. */
const LARGE = 1e150;
const SMALL = 1e-150;

/** A bound on the scaling loops, so termination never depends on the input. */
const MAX_SCALE_STEPS = 64;

/** Newton iterations for the cube root. Fixed count: the result must not depend on a tolerance. */
const CUBE_ROOT_ITERATIONS = 6;

/**
 * The cube root of `x`.
 *
 * The argument is split exactly into `mantissa * 2^exponent`, the exponent is rounded down to a
 * multiple of three so the final scaling is a power of two, and the remaining value in [1, 16) is
 * solved by Newton's iteration from a linear first guess. Five iterations already reach 2.3e-16
 * relative error from that guess; six are used so the count is not the tightest thing in the
 * function. It is fixed rather than tolerance-driven, so the result is a pure function of the
 * argument.
 */
export function cbrt(x: number): number {
  if (x !== x) return NaN;
  if (x === 0) return 0;
  if (x === Infinity || x === -Infinity) return x;
  const negative = x < 0;
  const {mantissa, exponent} = decompose(Math.abs(x));
  const remainder = ((exponent % 3) + 3) % 3;
  const scaled = scaleByPowerOfTwo(mantissa, remainder);
  const shift = (exponent - remainder) / 3;
  let y = 1 + (scaled - 1) * 0.26;
  for (let i = 0; i < CUBE_ROOT_ITERATIONS; i++) {
    y = (2 * y + scaled / (y * y)) / 3;
  }
  const value = scaleByPowerOfTwo(y, shift);
  return canonicalZero(negative ? -value : value);
}

/** Moves the components into a range where their squares neither overflow nor underflow. */
function scaleComponents(components: number[]): number {
  let exponent = 0;
  for (let step = 0; step < MAX_SCALE_STEPS; step++) {
    let tooLarge = false;
    let tooSmall = true;
    let anyNonZero = false;
    for (let i = 0; i < components.length; i++) {
      const value = components[i]!;
      if (value !== 0) anyNonZero = true;
      if (value > LARGE) tooLarge = true;
      if (value >= SMALL) tooSmall = false;
    }
    // A zero component does not stop the scaling: it is the non-zero ones that would underflow.
    if (!anyNonZero) break;
    if (tooLarge) {
      for (let i = 0; i < components.length; i++) components[i] = components[i]! * DOWN;
      exponent += 64;
    } else if (tooSmall) {
      for (let i = 0; i < components.length; i++) components[i] = components[i]! * UP;
      exponent -= 64;
    } else {
      break;
    }
  }
  return exponent;
}

/**
 * The Euclidean length of two components, `sqrt(x² + y²)`.
 *
 * The components are scaled by a power of two before squaring, so a length near the largest or
 * smallest double does not overflow or underflow on the way; the scaling is undone afterwards.
 * `Math.hypot` is not used, and neither is a `max`-based rewrite: the policy forbids both.
 */
export function length(x: number, y: number): number {
  if (x !== x || y !== y) return NaN;
  if (x === Infinity || x === -Infinity || y === Infinity || y === -Infinity) return Infinity;
  const components = [Math.abs(x), Math.abs(y)];
  const exponent = scaleComponents(components);
  const a = components[0]!;
  const b = components[1]!;
  return canonicalZero(scaleByPowerOfTwo(Math.sqrt(a * a + b * b), exponent));
}

/** The Euclidean length of three components, `sqrt(x² + y² + z²)`. */
export function length3(x: number, y: number, z: number): number {
  if (x !== x || y !== y || z !== z) return NaN;
  if (
    x === Infinity ||
    x === -Infinity ||
    y === Infinity ||
    y === -Infinity ||
    z === Infinity ||
    z === -Infinity
  ) {
    return Infinity;
  }
  const components = [Math.abs(x), Math.abs(y), Math.abs(z)];
  const exponent = scaleComponents(components);
  const a = components[0]!;
  const b = components[1]!;
  const c = components[2]!;
  return canonicalZero(scaleByPowerOfTwo(Math.sqrt(a * a + b * b + c * c), exponent));
}
