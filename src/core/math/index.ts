// The deterministic math kernel.
//
// Every function here is built from operations whose result is exactly specified — `+ - * / %`,
// comparisons, integer operations, `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul`,
// `Math.fround` — so the same argument gives the same bits on every engine. The host's
// `Math.sin`, `Math.exp`, `Math.pow` and the rest are implementation-approximated and are rejected
// by the lint rule in tools/lint/forbidden-ops.
//
// Accuracy is stated rather than perfect: README.md gives the argument reduction, the polynomial
// degree and the measured worst-case error of each function.
export {canonicalZero} from './canonical.ts';
export {atan, atan2, cos, sin, tan} from './trig.ts';
export {exp, log, pow} from './exponential.ts';
export {cbrt, length, length3} from './roots.ts';
export {decompose, scaleByPowerOfTwo} from './scale.ts';
export {maxInAnyOrder, minInAnyOrder, sumInIndexOrder, sumInTotalOrder} from './reduce.ts';
export {compareNumbers, isSorted, sortByKeys, sortNumbers} from './sort.ts';
