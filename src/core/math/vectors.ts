// The short vector set the startup self-test hashes, and the shape of a kernel vector.
//
// The full vector set lives in tests/numerics/vectors.ts and adds cases for the tests and the
// cross-runtime harness. This short set is the part the core itself carries, because the startup
// self-test runs inside the service and inside any client generation path, where nothing from the
// test tree is importable. Both sets are lists in a fixed order, and both are hashed in that
// order, so a hash identifies the set as well as the kernel.
import {atan, atan2, cos, sin, tan} from './trig.ts';
import {exp, log, pow} from './exponential.ts';
import {cbrt, length, length3} from './roots.ts';

/** The name of a kernel function, as it appears in a vector and in a hash row. */
export type KernelName =
  | 'sin'
  | 'cos'
  | 'tan'
  | 'atan'
  | 'atan2'
  | 'exp'
  | 'log'
  | 'pow'
  | 'cbrt'
  | 'length'
  | 'length3';

/** One kernel function, applied to two arguments; a unary function ignores the second. */
export type KernelFunction = {
  readonly name: KernelName;
  readonly arity: 1 | 2 | 3;
  readonly apply: (a: number, b: number, c: number) => number;
};

export type KernelVector = {
  readonly fn: KernelName;
  readonly args: readonly number[];
};

/** Every kernel function, in the order the vectors and the hashes use. */
export const KERNEL_FUNCTIONS: readonly KernelFunction[] = [
  {name: 'sin', arity: 1, apply: a => sin(a)},
  {name: 'cos', arity: 1, apply: a => cos(a)},
  {name: 'tan', arity: 1, apply: a => tan(a)},
  {name: 'atan', arity: 1, apply: a => atan(a)},
  {name: 'atan2', arity: 2, apply: (a, b) => atan2(a, b)},
  {name: 'exp', arity: 1, apply: a => exp(a)},
  {name: 'log', arity: 1, apply: a => log(a)},
  {name: 'pow', arity: 2, apply: (a, b) => pow(a, b)},
  {name: 'cbrt', arity: 1, apply: a => cbrt(a)},
  {name: 'length', arity: 2, apply: (a, b) => length(a, b)},
  {name: 'length3', arity: 3, apply: (a, b, c) => length3(a, b, c)},
];

/**
 * The arguments every unary kernel function is probed with.
 *
 * The list is the same for every function, so one list covers all of them: both zeros, a
 * subnormal, the smallest normal, the largest double, both infinities, NaN, values that straddle
 * the reduction boundaries, and a few ordinary values.
 */
export const UNARY_ARGUMENTS: readonly number[] = [
  0,
  -0,
  5e-324,
  -5e-324,
  2.2250738585072014e-308,
  1.7976931348623157e308,
  -1.7976931348623157e308,
  Infinity,
  -Infinity,
  NaN,
  1e21,
  1e-21,
  0.5,
  1,
  -1,
  1.5,
  2,
  3,
  7,
  1 / 3,
  0.7853981633974483,
  1.5707963267948966,
  3.141592653589793,
  -2.5,
  1e6,
  1e15,
];

/** The argument pairs every binary kernel function is probed with. */
export const BINARY_ARGUMENTS: readonly (readonly [number, number])[] = [
  [0, 0],
  [-0, 0],
  [0, -0],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [2, 3],
  [-2, 3],
  [2, -3],
  [0.5, 2],
  [1e150, 1e150],
  [1e-150, 1e-150],
  [1e308, 1e308],
  [1e-320, 1e-320],
  [Infinity, 1],
  [1, Infinity],
  [-Infinity, 2],
  [NaN, 1],
  [1, NaN],
  [3, 0.5],
  [10, 20],
];

/** The argument triples the three-component length is probed with. */
export const TERNARY_ARGUMENTS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 2, 2],
  [-1, -2, -2],
  [1e150, 1e150, 1e150],
  [1e-150, 1e-150, 1e-150],
  [Infinity, 0, 0],
  [0, NaN, 0],
  [3, 4, 12],
];

/** The short vector set: every kernel function over the argument lists above. */
export const KERNEL_VECTORS: readonly KernelVector[] = KERNEL_FUNCTIONS.flatMap((fn): KernelVector[] => {
  if (fn.arity === 1) return UNARY_ARGUMENTS.map(value => ({fn: fn.name, args: [value]}));
  if (fn.arity === 2) return BINARY_ARGUMENTS.map(args => ({fn: fn.name, args}));
  return TERNARY_ARGUMENTS.map(args => ({fn: fn.name, args}));
});

/** Applies the named kernel function to a vector's arguments. */
export function evaluateVector(vector: KernelVector): number {
  const fn = KERNEL_FUNCTIONS.find(candidate => candidate.name === vector.fn);
  if (fn === undefined) throw new Error(`unknown kernel function "${vector.fn}"`);
  const [a = 0, b = 0, c = 0] = vector.args;
  return fn.apply(a, b, c);
}
