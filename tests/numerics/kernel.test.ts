// The math kernel: exact values, canonical zeros, the documented behaviour at the extremes, and
// the error bounds README.md states.
//
// The bounds are asserted over a smaller sample than tests/numerics/error-bounds.ts measures, so
// this file stays fast; the numbers asserted here are the ones README.md publishes, with a margin
// over what was measured.
import {describe, expect, test} from 'bun:test';
import {
  atan,
  atan2,
  cbrt,
  cos,
  exp,
  length,
  length3,
  log,
  maxInAnyOrder,
  minInAnyOrder,
  pow,
  sin,
  sumInIndexOrder,
  tan,
} from '../../src/core/math/index.ts';
import {KERNEL_FUNCTIONS} from '../../src/core/math/vectors.ts';
import {VECTORS, evaluateVector} from './vectors.ts';

/** A deterministic sample of `count` values in [low, high]. */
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

const SAMPLE_COUNT = 20_000;
const LIMIT = 9007199254740992; // 2^53

function worstAbsolute(kernel: (x: number) => number, host: (x: number) => number, low: number, high: number): number {
  let worst = 0;
  for (const x of samples(SAMPLE_COUNT, low, high)) {
    const a = kernel(x);
    const b = host(x);
    if (a !== a || b !== b) continue;
    const error = Math.abs(a - b);
    if (error > worst) worst = error;
  }
  return worst;
}

function worstRelative(kernel: (x: number) => number, host: (x: number) => number, low: number, high: number): number {
  let worst = 0;
  for (const x of samples(SAMPLE_COUNT, low, high)) {
    const a = kernel(x);
    const b = host(x);
    if (a !== a || b !== b) continue;
    const error = Math.abs(a - b) / Math.abs(b);
    if (error > worst) worst = error;
  }
  return worst;
}

describe('the kernel at exact values', () => {
  test('trigonometric identities hold at the obvious points', () => {
    expect(sin(0)).toBe(0);
    expect(cos(0)).toBe(1);
    expect(tan(0)).toBe(0);
    expect(atan(0)).toBe(0);
    expect(atan(1)).toBeCloseTo(0.7853981633974483, 15);
    expect(atan2(1, 1)).toBeCloseTo(0.7853981633974483, 15);
    expect(atan2(0, 1)).toBe(0);
    expect(atan2(1, 0)).toBe(1.5707963267948966);
    expect(atan2(0, -1)).toBe(3.141592653589793);
  });

  test('exp, log and pow are inverse at the points where they must be', () => {
    expect(exp(0)).toBe(1);
    expect(log(1)).toBe(0);
    expect(pow(2, 10)).toBe(1024);
    expect(pow(-2, 3)).toBe(-8);
    expect(pow(-2, 2)).toBe(4);
    expect(pow(0.5, 0)).toBe(1);
    expect(cbrt(27)).toBe(3);
    expect(cbrt(-8)).toBe(-2);
    expect(length(3, 4)).toBe(5);
    expect(length3(3, 4, 12)).toBe(13);
  });

  test('sin and cos stay on the unit circle', () => {
    for (const x of samples(SAMPLE_COUNT, -LIMIT, LIMIT)) {
      const s = sin(x);
      const c = cos(x);
      expect(Math.abs(s * s + c * c - 1)).toBeLessThanOrEqual(4e-15);
    }
  });

  test('atan2 agrees with atan in every quadrant', () => {
    for (const x of samples(300, -100, 100, 0x1234567)) {
      for (const y of samples(300, -100, 100, 0x7654321)) {
        if (x === 0) continue;
        const expected = Math.atan(y / x) + (x < 0 ? (y >= 0 ? Math.PI : -Math.PI) : 0);
        expect(Math.abs(atan2(y, x) - expected)).toBeLessThanOrEqual(4e-15);
      }
    }
  });
});

describe('canonical zeros', () => {
  test('no kernel function returns -0 for any vector argument', () => {
    const negatives: string[] = [];
    for (const vector of VECTORS) {
      const result = evaluateVector(vector);
      if (Object.is(result, -0)) negatives.push(`${vector.fn}(${vector.args.join(', ')})`);
    }
    expect(negatives).toEqual([]);
  });

  test('the zeros that could go either way come back as +0', () => {
    for (const value of [
      sin(-0),
      cos(-0) - 1,
      tan(-0),
      atan(-0),
      atan2(-0, 1),
      exp(-800),
      cbrt(-0),
      pow(-0, 3),
      length(-0, -0),
      length3(-0, -0, -0),
      sumInIndexOrder([-0, -0]),
      minInAnyOrder([-0]),
      maxInAnyOrder([-0]),
    ]) {
      expect(Object.is(value, -0)).toBe(false);
    }
  });
});

describe('the kernel at the extremes', () => {
  test('arguments outside the documented domain give NaN, not a wrong number', () => {
    expect(sin(1e21)).toBeNaN();
    expect(sin(Infinity)).toBeNaN();
    expect(sin(-Infinity)).toBeNaN();
    // 2^53 + 1 is not representable, so the first argument past the limit is 2^53 + 2.
    expect(cos(9007199254740992)).not.toBeNaN();
    expect(cos(9007199254740994)).toBeNaN();
    expect(tan(Infinity)).toBeNaN();
    expect(sin(NaN)).toBeNaN();
  });

  test('exp and log saturate rather than wrap', () => {
    expect(exp(1000)).toBe(Infinity);
    expect(exp(-1000)).toBe(0);
    expect(log(0)).toBe(-Infinity);
    expect(log(-1)).toBeNaN();
    expect(log(Infinity)).toBe(Infinity);
    expect(log(NaN)).toBeNaN();
  });

  test('roots and lengths keep their signs and stay finite', () => {
    expect(cbrt(Infinity)).toBe(Infinity);
    expect(cbrt(-Infinity)).toBe(-Infinity);
    expect(cbrt(NaN)).toBeNaN();
    expect(length(Infinity, 0)).toBe(Infinity);
    expect(length(NaN, 1)).toBeNaN();
    expect(length(1e308, 1e308)).toBeLessThan(Infinity);
    expect(length(1e-320, 1e-320)).toBeGreaterThan(0);
    expect(length3(1e308, 1e308, 1e308)).toBeLessThan(Infinity);
  });

  test('pow follows the rules a generator relies on', () => {
    expect(pow(-2, 0.5)).toBeNaN();
    expect(pow(1, NaN)).toBe(1);
    expect(pow(NaN, 0)).toBe(1);
    expect(pow(0, -1)).toBe(Infinity);
    expect(pow(0, 3)).toBe(0);
    expect(pow(2, 1024)).toBe(Infinity);
    expect(pow(2, -1024)).toBe(0);
  });

  test('the vector set covers both zeros, denormals, infinities, NaN and extreme arguments', () => {
    const seen = new Set<string>();
    for (const vector of VECTORS) {
      for (const argument of vector.args) {
        if (Object.is(argument, -0)) seen.add('-0');
        else if (argument === 0) seen.add('+0');
        else if (argument !== argument) seen.add('NaN');
        else if (argument === Infinity) seen.add('+Infinity');
        else if (argument === -Infinity) seen.add('-Infinity');
        else if (Math.abs(argument) < 2.2250738585072014e-308 && argument !== 0) seen.add('denormal');
        else if (Math.abs(argument) > 1e300) seen.add('extreme');
      }
    }
    expect([...seen].sort()).toEqual(['+0', '+Infinity', '-0', '-Infinity', 'NaN', 'denormal', 'extreme']);
  });

  test('every kernel function has vectors', () => {
    for (const fn of KERNEL_FUNCTIONS) {
      expect(VECTORS.filter(vector => vector.fn === fn.name).length).toBeGreaterThan(0);
    }
  });
});

describe('the documented error bounds', () => {
  test('sine and cosine stay within 1e-15 up to a million quadrants and 4e-15 to 2^53', () => {
    expect(worstAbsolute(sin, Math.sin, -1e6, 1e6)).toBeLessThanOrEqual(1e-15);
    expect(worstAbsolute(cos, Math.cos, -1e6, 1e6)).toBeLessThanOrEqual(1e-15);
    expect(worstAbsolute(sin, Math.sin, -LIMIT, LIMIT)).toBeLessThanOrEqual(4e-15);
    expect(worstAbsolute(cos, Math.cos, -LIMIT, LIMIT)).toBeLessThanOrEqual(4e-15);
  });

  test('tangent is within 1e-15 relative where it is bounded', () => {
    expect(worstRelative(tan, Math.tan, -1, 1)).toBeLessThanOrEqual(1e-15);
  });

  test('arctangent is within 1e-15 absolute', () => {
    expect(worstAbsolute(atan, Math.atan, -1e6, 1e6)).toBeLessThanOrEqual(1e-15);
  });

  test('exp, log and cbrt are within 1e-15 relative', () => {
    expect(worstRelative(exp, Math.exp, -700, 700)).toBeLessThanOrEqual(1e-15);
    expect(worstRelative(log, Math.log, 1e-300, 1e300)).toBeLessThanOrEqual(1e-15);
    expect(worstRelative(cbrt, Math.cbrt, -1e300, 1e300)).toBeLessThanOrEqual(1e-15);
  });

  test('atan2 is within 2e-15 absolute and length within 1e-15 relative', () => {
    const xs = samples(SAMPLE_COUNT, -1e6, 1e6, 0x9e3779b9);
    const ys = samples(SAMPLE_COUNT, -1e6, 1e6, 0x85ebca6b);
    let worstAtan2 = 0;
    let worstLength = 0;
    let worstLength3 = 0;
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      worstAtan2 = Math.max(worstAtan2, Math.abs(atan2(y, x) - Math.atan2(y, x)));
      worstLength = Math.max(worstLength, Math.abs(length(x, y) - Math.hypot(x, y)) / Math.hypot(x, y));
      const host3 = Math.hypot(x, y, x + y);
      worstLength3 = Math.max(worstLength3, Math.abs(length3(x, y, x + y) - host3) / host3);
    }
    expect(worstAtan2).toBeLessThanOrEqual(2e-15);
    expect(worstLength).toBeLessThanOrEqual(1e-15);
    expect(worstLength3).toBeLessThanOrEqual(1e-15);
  });

  test('pow is within 1e-14 relative', () => {
    const xs = samples(SAMPLE_COUNT, 0.1, 10, 0x9e3779b9);
    const ys = samples(SAMPLE_COUNT, -4, 4, 0x85ebca6b);
    let worst = 0;
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const x = xs[i]!;
      const y = ys[i]!;
      const a = pow(x, y);
      const b = Math.pow(x, y);
      if (a !== a || b !== b || b === 0) continue;
      worst = Math.max(worst, Math.abs(a - b) / Math.abs(b));
    }
    expect(worst).toBeLessThanOrEqual(1e-14);
  });
});
