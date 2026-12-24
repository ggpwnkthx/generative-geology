// The full kernel vector set: the core's short set plus the cases the tests and the cross-runtime
// harness add.
//
// The short set in src/core/math/vectors.ts is what the startup self-test hashes, because the
// self-test runs where nothing from the test tree can be imported. This file is the set the tests
// and tests/cross-runtime/harness.ts hash, and it is deliberately larger: it walks the argument
// reduction boundaries, the documented domain limits and the special cases each function has to
// get right. The order is fixed and part of the hash.
import {
  KERNEL_VECTORS as CORE_VECTORS,
  evaluateVector,
  type KernelName,
  type KernelVector,
} from '../../src/core/math/vectors.ts';

export {evaluateVector};
export type {KernelName, KernelVector};

function unary(fn: KernelName, values: readonly number[]): KernelVector[] {
  return values.map(value => ({fn, args: [value]}));
}

function binary(fn: KernelName, pairs: readonly (readonly [number, number])[]): KernelVector[] {
  return pairs.map(args => ({fn, args}));
}

function ternary(fn: KernelName, triples: readonly (readonly [number, number, number])[]): KernelVector[] {
  return triples.map(args => ({fn, args}));
}

/** Angles on and around the quadrant boundaries, and at the edges of the documented domain. */
const ANGLES: readonly number[] = [
  0.39269908169872414, // π/8
  0.7853981633974483, // π/4
  1.5707963267948966, // π/2
  2.356194490192345, // 3π/4
  3.141592653589793, // π
  6.283185307179586, // 2π
  -0.7853981633974483,
  -3.141592653589793,
  1.5707963267948966 - 1e-15,
  1.5707963267948966 + 1e-15,
  1048575.5, // just below the medium reduction's limit
  1048576.5, // just above it
  1647100.0,
  1e6,
  -1e6,
  1e12,
  -1e12,
  9007199254740992, // 2^53, the last argument the reduction is defined for
  9007199254740994, // 2^53 + 2, the first double past it: NaN (2^53 + 1 is not representable)
  -9007199254740992,
  1e17,
  1e300,
];

const ATAN_ARGUMENTS: readonly number[] = [
  0.198912367379658, // tan(π/16)
  0.41421356237309503, // tan(π/8)
  1,
  -1,
  1.0000000000000002,
  0.9999999999999999,
  2,
  -2,
  1e-300,
  -1e-300,
  1e300,
  -1e300,
];

const EXP_ARGUMENTS: readonly number[] = [709.782712893384, -745.1332191019412, 709.7, -745.1, 0.5, -0.5, 1, -1, 100, -100];

const LOG_ARGUMENTS: readonly number[] = [
  1,
  1.4142135623730951, // √2, the folding point
  1.4142135623730954,
  0.7071067811865476,
  2,
  0.5,
  2.718281828459045,
  5e-324,
  1e-320,
  2.2250738585072014e-308,
  1.7976931348623157e308,
  3,
  1e21,
];

const CUBE_ROOT_ARGUMENTS: readonly number[] = [1, 8, 27, -8, -27, 1e-300, -1e-300, 1e300, -1e300, 2, 0.001];

const POW_PAIRS: readonly (readonly [number, number])[] = [
  [2, 10],
  [-2, 3],
  [-2, 2],
  [-2, 0.5],
  [0.5, 0.5],
  [1, NaN],
  [NaN, 0],
  [0, -1],
  [0, 3],
  [1e300, 2],
  [1e-300, 2],
  [1e300, -2],
  [2, 1024],
  [2, 1025],
  [2, -1024],
  [-1, 0.5],
  [3, 1 / 3],
  [10, 20],
];

const LENGTH_PAIRS: readonly (readonly [number, number])[] = [
  [3, 4],
  [-3, -4],
  [1e200, 1e-200],
  [1e308, 1e308],
  [1e-320, 1e-320],
  [0, 0],
  [-0, -0],
  [0, 1e-200],
  [1e150, 1e150],
  [1e-150, 1e-150],
  [5e-324, 0],
];

const LENGTH_TRIPLES: readonly (readonly [number, number, number])[] = [
  [3, 4, 12],
  [-3, -4, -12],
  [1e308, 1e308, 1e308],
  [1e-320, 1e-320, 1e-320],
  [0, 0, 0],
  [1e200, 1e-200, 0],
  [0, 1e-200, 0],
];

/** The cases the tests add to the core's short set. */
export const EXTRA_VECTORS: readonly KernelVector[] = [
  ...unary('sin', ANGLES),
  ...unary('cos', ANGLES),
  ...unary('tan', ANGLES),
  ...unary('atan', ATAN_ARGUMENTS),
  ...unary('exp', EXP_ARGUMENTS),
  ...unary('log', LOG_ARGUMENTS),
  ...unary('cbrt', CUBE_ROOT_ARGUMENTS),
  ...binary('atan2', [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
    [0, -1],
    [1, 0],
    [-1, 0],
    [1e-300, 1e300],
    [1e300, 1e-300],
    [3, 4],
    [-3, -4],
  ]),
  ...binary('pow', POW_PAIRS),
  ...binary('length', LENGTH_PAIRS),
  ...ternary('length3', LENGTH_TRIPLES),
];

/** Every vector the tests and the cross-runtime harness hash, in a fixed order. */
export const VECTORS: readonly KernelVector[] = [...CORE_VECTORS, ...EXTRA_VECTORS];
