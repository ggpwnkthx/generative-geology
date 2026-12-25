// The lattice hash under noise: the same bits everywhere, and no pattern along the lattice.
//
// Noise reads the low bits for a gradient direction at neighbouring integer points, so that is
// what is tested: counts in small bins, and how many bits change from one point to the next.
import {describe, expect, test} from 'bun:test';
import {DEV_SEED, GENERATOR_VERSION, gradientNoise, latticeHash, latticeKey, normalizeSeed} from '@planet/core';

const context = {seed: normalizeSeed(DEV_SEED), generatorVersion: GENERATOR_VERSION, featureKind: 16, octave: 12};
const KEY = latticeKey(context);

/** The chi-square statistic of counts against an even spread. */
function chiSquare(counts: readonly number[]): number {
  const expected = counts.reduce((sum, count) => sum + count, 0) / counts.length;
  return counts.reduce((sum, count) => sum + ((count - expected) * (count - expected)) / expected, 0);
}

function bitCount(value: number): number {
  let bits = 0;
  for (let v = value >>> 0; v !== 0; v >>>= 1) bits += v & 1;
  return bits;
}

describe('determinism', () => {
  test('known points keep their bits', () => {
    const points = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, -1, -1], [2147483647, -2147483648, 12345]] as const;
    expect(points.map(([i, j, k]) => latticeHash([1, 2, 3, 4], i, j, k))).toMatchInlineSnapshot(`
      [
        1514367802,
        392219848,
        838967959,
        67361232,
        -2119380027,
        1347917460,
      ]
    `);
  });

  test('the key is a pure function of every part of its context', () => {
    expect(latticeKey({...context})).toEqual(KEY);
    expect(latticeKey({...context, octave: 13})).not.toEqual(KEY);
    expect(latticeKey({...context, featureKind: 17})).not.toEqual(KEY);
    expect(latticeKey({...context, generatorVersion: 'other'})).not.toEqual(KEY);
    expect(latticeKey({...context, seed: normalizeSeed('other')})).not.toEqual(KEY);
  });
});

describe('distribution', () => {
  // Blocks around the origin and out where 2 m octaves put the surface of the planet.
  const blocks = [[-24, -24, -24], [2_000_000, -1_500_000, 700_000]] as const;
  const SIDE = 48;

  test('the low, middle and high bits are spread evenly over a block of points', () => {
    for (const [x, y, z] of blocks) {
      for (const shift of [0, 4, 14, 28]) {
        const counts = new Array<number>(16).fill(0);
        for (let i = 0; i < SIDE; i++) {
          for (let j = 0; j < SIDE; j++) {
            for (let k = 0; k < SIDE; k++) counts[(latticeHash(KEY, x + i, y + j, z + k) >>> shift) & 15]!++;
          }
        }
        // 15 degrees of freedom: 44 is passed by chance once in ten thousand.
        expect(chiSquare(counts)).toBeLessThan(44);
      }
    }
  });

  test('a step along any axis changes half of the bits, and pairs of neighbours are independent', () => {
    for (const [x, y, z] of blocks) {
      for (const [di, dj, dk] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, -1, 0], [1, 1, 1]] as const) {
        let changed = 0;
        const pairs = new Array<number>(256).fill(0);
        for (let i = 0; i < SIDE; i++) {
          for (let j = 0; j < SIDE; j++) {
            for (let k = 0; k < SIDE; k++) {
              const a = latticeHash(KEY, x + i, y + j, z + k);
              const b = latticeHash(KEY, x + i + di, y + j + dj, z + k + dk);
              changed += bitCount(a ^ b);
              pairs[((a & 15) << 4) | (b & 15)]!++;
            }
          }
        }
        // 3.5 million bits: the standard error of the mean is 0.0085 bits.
        expect(Math.abs(changed / SIDE ** 3 - 16)).toBeLessThan(0.05);
        // 255 degrees of freedom: 347 is passed by chance about once in ten thousand.
        expect(chiSquare(pairs)).toBeLessThan(347);
      }
    }
  });

  test('two octaves share nothing', () => {
    const other = latticeKey({...context, octave: 13});
    let changed = 0;
    for (let i = 0; i < 50_000; i++) changed += bitCount(latticeHash(KEY, i, -i, 7) ^ latticeHash(other, i, -i, 7));
    expect(Math.abs(changed / 50_000 - 16)).toBeLessThan(0.1);
  });

  test('swapping coordinates gives another value', () => {
    let equal = 0;
    for (let i = 0; i < 100; i++) {
      for (let j = i + 1; j < 100; j++) if (latticeHash(KEY, i, j, 0) === latticeHash(KEY, j, i, 0)) equal++;
    }
    expect(equal).toBe(0);
  });
});

test('gradient noise stays in [-1, 1], averages to nothing and is continuous across its lattice', () => {
  let sum = 0;
  let largest = 0;
  const count = 200_000;
  for (let i = 0; i < count; i++) {
    const value = gradientNoise(KEY, i * 0.317, i * 0.211 - 500, 1000 - i * 0.137);
    sum += value;
    if (Math.abs(value) > largest) largest = Math.abs(value);
  }
  expect(largest).toBeLessThanOrEqual(1);
  expect(largest).toBeGreaterThan(0.7);
  expect(Math.abs(sum / count)).toBeLessThan(0.01);
  for (let i = -50; i < 50; i++) {
    const y = i * 0.37;
    expect(Math.abs(gradientNoise(KEY, i, y, 0.5) - gradientNoise(KEY, i - 1e-9, y, 0.5))).toBeLessThan(1e-7);
  }
});
