// Indexed randomness: the same value for the same key, whatever order the values are asked in.
//
// This is the property a worker pool depends on. A shared PRNG would give a different planet
// whenever two jobs interleaved differently, and the difference would only show up as a hash
// mismatch between two regions weeks later.
import {describe, expect, test} from 'bun:test';
import {hashBytes, hashHex, randomInt, randomUnit, randomWords, type RandomKey} from '@planet/core';

const SEED = Uint8Array.from([0x70, 0x6c, 0x61, 0x6e, 0x65, 0x74]);

function key(overrides: Partial<RandomKey> = {}): RandomKey {
  return {seed: SEED, generatorVersion: '0.0.0-dev', featureKind: 7, ownerId: 42n, index: 3, ...overrides};
}

/** A deterministic Fisher–Yates shuffle, so the "randomized order" tests are reproducible. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let state = seed;
  for (let i = out.length - 1; i > 0; i--) {
    state = Math.imul(state ^ (state >>> 15), 0x85ebca6b);
    state = (state + 0x6d2b79f5) | 0;
    const j = (state >>> 0) % (i + 1);
    const swap = out[i]!;
    out[i] = out[j]!;
    out[j] = swap;
  }
  return out;
}

describe('indexed randomness', () => {
  test('the same key always gives the same value', () => {
    expect(randomUnit(key())).toBe(randomUnit(key()));
    expect(randomWords(key())).toEqual(randomWords(key()));
    expect(randomInt(key(), 1000)).toBe(randomInt(key(), 1000));
  });

  test('the value does not depend on the order or the number of earlier calls', () => {
    const keys = Array.from({length: 64}, (_unused, index) => key({index}));
    const first: number[] = keys.map(k => randomUnit(k));
    for (const order of [shuffled(keys, 1), shuffled(keys, 2), shuffled(keys, 3), [...keys].reverse()]) {
      for (const k of order) expect(randomUnit(k)).toBe(first[k.index]!);
    }
    // And after a burst of unrelated calls in between.
    for (let i = 0; i < 500; i++) randomUnit(key({featureKind: 99, index: i}));
    for (const k of keys) expect(randomUnit(k)).toBe(first[k.index]!);
  });

  test('every component of the key changes the value', () => {
    const base = randomUnit(key());
    const variants = [
      key({seed: Uint8Array.from([0x70, 0x6c, 0x61, 0x6e, 0x65, 0x74, 0x21])}),
      key({generatorVersion: '0.0.0-dev.1'}),
      key({featureKind: 8}),
      key({ownerId: 43n}),
      key({index: 4}),
    ];
    for (const variant of variants) expect(randomUnit(variant)).not.toBe(base);
  });

  test('a seed of different length is a different seed', () => {
    expect(randomUnit(key({seed: Uint8Array.from([1, 2])}))).not.toBe(
      randomUnit(key({seed: Uint8Array.from([1, 2, 0])})),
    );
  });

  test('randomUnit stays in [0, 1) and is a multiple of 2^-53', () => {
    let sum = 0;
    const count = 20_000;
    for (let index = 0; index < count; index++) {
      const value = randomUnit(key({index}));
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      expect(value * 9007199254740992).toBe(Math.floor(value * 9007199254740992));
      sum += value;
    }
    // A uniform sample of 20,000 values has a mean within a few thousandths of 0.5.
    expect(Math.abs(sum / count - 0.5)).toBeLessThan(0.02);
  });

  test('randomInt stays in range, including at the edges of the bound', () => {
    for (const bound of [1, 2, 3, 1000, 4294967295, 4294967296]) {
      for (let index = 0; index < 200; index++) {
        const value = randomInt(key({index}), bound);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(bound);
      }
    }
    expect(randomInt(key(), 1)).toBe(0);
  });

  test('randomInt is not biased towards the low values', () => {
    // With a bound that does not divide 2^32, a plain remainder would favour small values; the
    // counts here stay inside what a uniform sample gives.
    const bound = 3_000_000_000;
    const counts = new Array<number>(3).fill(0);
    const samples = 3_000;
    for (let index = 0; index < samples; index++) counts[randomInt(key({index}), bound) % 3]! += 1;
    for (const count of counts) expect(Math.abs(count - samples / 3)).toBeLessThan(samples * 0.05);
  });

  test('a malformed key is rejected rather than silently hashed', () => {
    expect(() => randomUnit(key({index: -1}))).toThrow(/index/);
    expect(() => randomUnit(key({index: 1.5}))).toThrow(/index/);
    expect(() => randomUnit(key({featureKind: -1}))).toThrow(/featureKind/);
    expect(() => randomUnit(key({featureKind: 4294967296}))).toThrow(/featureKind/);
    expect(() => randomUnit(key({ownerId: -1n}))).toThrow(/ownerId/);
    expect(() => randomUnit(key({ownerId: 1n << 128n}))).toThrow(/ownerId/);
    expect(() => randomUnit(key({seed: [1, 2, 3] as unknown as Uint8Array}))).toThrow(/seed/);
    expect(() => randomInt(key(), 0)).toThrow(/bound/);
    expect(() => randomInt(key(), 4294967297)).toThrow(/bound/);
    expect(() => randomInt(key(), 2.5)).toThrow(/bound/);
  });
});

describe('the pure hash', () => {
  test('is stable and length-sensitive', () => {
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    expect(hashHex(hashBytes(bytes))).toBe(hashHex(hashBytes(Uint8Array.from([1, 2, 3, 4]))));
    expect(hashHex(hashBytes(bytes))).not.toBe(hashHex(hashBytes(Uint8Array.from([1, 2, 3, 4, 0]))));
    expect(hashHex(hashBytes(bytes))).not.toBe(hashHex(hashBytes(Uint8Array.from([1, 2, 3, 5]))));
  });

  test('is 32 hexadecimal digits', () => {
    expect(hashHex(hashBytes(Uint8Array.from([0])))).toMatch(/^[0-9a-f]{32}$/);
    expect(hashHex(hashBytes(new Uint8Array(0)))).toMatch(/^[0-9a-f]{32}$/);
  });

  test('spreads neighbouring inputs apart', () => {
    const hashes = new Set<string>();
    for (let value = 0; value < 2_000; value++) {
      hashes.add(hashHex(hashBytes(Uint8Array.from([value & 0xff, (value >> 8) & 0xff]))));
    }
    expect(hashes.size).toBe(2_000);
  });
});
