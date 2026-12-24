#!/usr/bin/env bun
// Measures the throughput of every kernel function on the machine it runs on.
//
// This is the measurement behind the G1 numerics gate: if the TypeScript kernel is fast enough,
// the kernel stays in TypeScript; if it is not, the decision record moves it to WebAssembly for
// both the service and the client. It reports the kernel next to the host implementation, because
// the interesting number is the ratio: the kernel exists to be deterministic, and what it costs is
// how much slower than the engine's own approximation it is.
//
//   bun tests/numerics/bench.ts            # human-readable table
//   bun tests/numerics/bench.ts --json     # the same numbers as JSON
import {atan, atan2, cbrt, cos, exp, length, length3, log, pow, sin, tan} from '../../src/core/math/index.ts';

const ITERATIONS = 2_000_000;
const WARMUP = 200_000;

type Row = {fn: string; kernelNs: number; hostNs: number; ratio: number};

const rows: Row[] = [];

function bench(fn: string, kernel: (x: number, y: number) => number, host: (x: number, y: number) => number): void {
  const xs = new Float64Array(ITERATIONS + WARMUP);
  const ys = new Float64Array(ITERATIONS + WARMUP);
  let state = 0x9e3779b9;
  for (let i = 0; i < xs.length; i++) {
    state = Math.imul(state ^ (state >>> 15), 0x85ebca6b);
    state = (state + 0x6d2b79f5) | 0;
    xs[i] = ((state >>> 0) / 4294967296) * 4 - 2;
    state = Math.imul(state ^ (state >>> 15), 0x85ebca6b);
    state = (state + 0x6d2b79f5) | 0;
    ys[i] = ((state >>> 0) / 4294967296) * 4 - 2;
  }

  const run = (f: (x: number, y: number) => number): number => {
    let sink = 0;
    for (let i = 0; i < WARMUP; i++) sink += f(xs[i]!, ys[i]!);
    const started = performance.now();
    for (let i = WARMUP; i < xs.length; i++) sink += f(xs[i]!, ys[i]!);
    const elapsed = performance.now() - started;
    // Keep the sink alive so the loop cannot be optimized away.
    if (sink !== sink) throw new Error('unreachable');
    return (elapsed * 1e6) / ITERATIONS;
  };

  const kernelNs = run(kernel);
  const hostNs = run(host);
  rows.push({fn, kernelNs, hostNs, ratio: kernelNs / hostNs});
}

bench('sin', (x, _y) => sin(x), (x, _y) => Math.sin(x));
bench('cos', (x, _y) => cos(x), (x, _y) => Math.cos(x));
bench('tan', (x, _y) => tan(x), (x, _y) => Math.tan(x));
bench('atan', (x, _y) => atan(x), (x, _y) => Math.atan(x));
bench('atan2', (x, y) => atan2(x, y), (x, y) => Math.atan2(x, y));
bench('exp', (x, _y) => exp(x), (x, _y) => Math.exp(x));
bench('log', (x, _y) => log(Math.abs(x) + 1e-3), (x, _y) => Math.log(Math.abs(x) + 1e-3));
bench('pow', (x, y) => pow(Math.abs(x) + 1e-3, y), (x, y) => Math.pow(Math.abs(x) + 1e-3, y));
bench('cbrt', (x, _y) => cbrt(x), (x, _y) => Math.cbrt(x));
bench('length', (x, y) => length(x, y), (x, y) => Math.hypot(x, y));
bench('length3', (x, y) => length3(x, y, x - y), (x, y) => Math.hypot(x, y, x - y));

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log(`${ITERATIONS} iterations per function, arguments in [-2, 2]`);
  console.log('');
  console.log('function  kernel ns/op  host ns/op  kernel/host');
  for (const row of rows) {
    console.log(
      `${row.fn.padEnd(9)} ${row.kernelNs.toFixed(1).padStart(12)} ${row.hostNs.toFixed(1).padStart(11)} ${row.ratio.toFixed(2).padStart(12)}`,
    );
  }
}
