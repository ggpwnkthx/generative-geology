#!/usr/bin/env bun
// Measures the worst-case error of every kernel function against the host implementation.
//
// This is the source of the error bounds in src/core/math/README.md and of the "measured
// worst-case error" the sprint asks each function to state. It is a script rather than a test
// because it samples a few hundred thousand arguments per function and takes a second or two;
// tests/numerics/kernel.test.ts asserts the same bounds over a smaller sample.
//
//   bun tests/numerics/error-bounds.ts            # human-readable table
//   bun tests/numerics/error-bounds.ts --json     # the same numbers as JSON
import {atan, atan2, cbrt, cos, exp, length, log, pow, sin, tan} from '../../src/core/math/index.ts';

const SAMPLES = 300_000;

/** A deterministic sample of `count` values in [low, high], from a fixed-seed integer stream. */
function samples(count: number, low: number, high: number, seed = 0x9e3779b9): Float64Array {
  const values = new Float64Array(count);
  let state = seed;
  for (let i = 0; i < count; i++) {
    state = Math.imul(state ^ (state >>> 15), 0x85ebca6b);
    state = (state + 0x6d2b79f5) | 0;
    values[i] = low + (high - low) * ((state >>> 0) / 4294967296);
  }
  return values;
}

type Row = {fn: string; range: string; measure: 'absolute' | 'relative'; worst: number; at: number};

const rows: Row[] = [];

function measure(
  fn: string,
  range: string,
  measureKind: 'absolute' | 'relative',
  kernel: (x: number) => number,
  host: (x: number) => number,
  low: number,
  high: number,
): void {
  let worst = 0;
  let at = low;
  for (const x of samples(SAMPLES, low, high)) {
    const a = kernel(x);
    const b = host(x);
    if (a !== a || b !== b) continue; // NaN on both sides is agreement, not error.
    const error = measureKind === 'absolute' ? Math.abs(a - b) : Math.abs(a - b) / Math.abs(b);
    if (error > worst) {
      worst = error;
      at = x;
    }
  }
  rows.push({fn, range, measure: measureKind, worst, at});
}

function measurePair(
  fn: string,
  range: string,
  measureKind: 'absolute' | 'relative',
  kernel: (x: number, y: number) => number,
  host: (x: number, y: number) => number,
  low: number,
  high: number,
): void {
  // Two different streams: sampling both components from one stream would only ever probe the
  // diagonal, where atan2 and length are unusually well behaved.
  const xs = samples(SAMPLES, low, high, 0x9e3779b9);
  const ys = samples(SAMPLES, low, high, 0x85ebca6b);
  let worst = 0;
  let at = low;
  for (let i = 0; i < SAMPLES; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    const a = kernel(x, y);
    const b = host(x, y);
    if (a !== a || b !== b) continue;
    const error = measureKind === 'absolute' ? Math.abs(a - b) : Math.abs(a - b) / Math.abs(b);
    if (error > worst) {
      worst = error;
      at = x;
    }
  }
  rows.push({fn, range, measure: measureKind, worst, at});
}

const LIMIT = 9007199254740992; // 2^53

measure('sin', '|x| ≤ 1e3', 'absolute', sin, Math.sin, -1e3, 1e3);
measure('sin', '|x| ≤ 1e6', 'absolute', sin, Math.sin, -1e6, 1e6);
measure('sin', '|x| ≤ 2^53', 'absolute', sin, Math.sin, -LIMIT, LIMIT);
measure('cos', '|x| ≤ 1e3', 'absolute', cos, Math.cos, -1e3, 1e3);
measure('cos', '|x| ≤ 1e6', 'absolute', cos, Math.cos, -1e6, 1e6);
measure('cos', '|x| ≤ 2^53', 'absolute', cos, Math.cos, -LIMIT, LIMIT);
// tan's error is an error in the reduced angle, so its relative error grows with |tan| itself;
// the |x| ≤ 1 row is where tan stays near 1 and the relative measure means something.
measure('tan', '|x| ≤ 1', 'relative', tan, Math.tan, -1, 1);
measure('tan', '|x| ≤ 1e3', 'relative', tan, Math.tan, -1e3, 1e3);
measure('atan', '|x| ≤ 1e6', 'absolute', atan, Math.atan, -1e6, 1e6);
measure('atan', '|x| ≤ 1e-8', 'absolute', atan, Math.atan, -1e-8, 1e-8);
measure('exp', '|x| ≤ 700', 'relative', exp, Math.exp, -700, 700);
measure('log', '1e-300 ≤ x ≤ 1e300', 'relative', log, Math.log, 1e-300, 1e300);
measure('cbrt', '|x| ≤ 1e300', 'relative', cbrt, Math.cbrt, -1e300, 1e300);
measurePair('atan2', '|x|,|y| ≤ 1e6', 'absolute', atan2, Math.atan2, -1e6, 1e6);
measurePair('length', '|x|,|y| ≤ 1e6', 'relative', length, Math.hypot, -1e6, 1e6);
measurePair('length', '|x|,|y| ≤ 1e300', 'relative', length, Math.hypot, -1e300, 1e300);
measurePair('pow', '0.1 ≤ x ≤ 10, |y| ≤ 4', 'relative', pow, Math.pow, 0.1, 10);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log(`${SAMPLES} samples per row, worst-case error against the host implementation`);
  console.log('');
  console.log('function  range                        measure   worst         at');
  for (const row of rows) {
    console.log(
      `${row.fn.padEnd(9)} ${row.range.padEnd(28)} ${row.measure.padEnd(9)} ${row.worst.toExponential(3).padEnd(13)} ${row.at}`,
    );
  }
}
