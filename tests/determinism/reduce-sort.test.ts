// Reductions and sorts that depend on the data and nothing else.
//
// The failure this guards against is not a wrong number but a *different* number: a sum that
// depends on the order a worker pool happened to finish jobs in, or a sort that keeps two tied
// items in arrival order. Both are invisible on one machine and show up as a hash mismatch
// between two regions.
import {describe, expect, test} from 'bun:test';
import {
  compareNumbers,
  isSorted,
  maxInAnyOrder,
  minInAnyOrder,
  sortByKeys,
  sortNumbers,
  sumInIndexOrder,
  sumInTotalOrder,
} from '@planet/core';

/** A deterministic Fisher–Yates shuffle. */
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

/** Values whose sum depends on the order, so an order-dependent reduction would show. */
function awkwardValues(count: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < count; i++) values.push(i % 2 === 0 ? 1e16 : -1e16 + (i % 7));
  return values;
}

describe('reductions', () => {
  test('a sum in index order is a function of the array', () => {
    const values = awkwardValues(64);
    expect(sumInIndexOrder(values)).toBe(sumInIndexOrder([...values]));
  });

  test('a sum in total order depends only on the multiset', () => {
    const values = awkwardValues(64);
    const expected = sumInTotalOrder(values);
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(sumInTotalOrder(shuffled(values, seed))).toBe(expected);
    }
    // …and the two orders really are different sums here, so the test is not vacuous.
    expect(sumInIndexOrder(shuffled(values, 1))).not.toBe(sumInIndexOrder(values));
  });

  test('minimum and maximum do not depend on the order', () => {
    const values = [3, -1, 4, -1, 5, -9, 2, 6];
    for (const seed of [1, 2, 3]) {
      const order = shuffled(values, seed);
      expect(minInAnyOrder(order)).toBe(-9);
      expect(maxInAnyOrder(order)).toBe(6);
    }
    expect(minInAnyOrder([])).toBe(Infinity);
    expect(maxInAnyOrder([])).toBe(-Infinity);
  });

  test('a NaN in a reduction poisons it rather than being skipped', () => {
    expect(minInAnyOrder([1, NaN, 3])).toBeNaN();
    expect(maxInAnyOrder([NaN, 1, 3])).toBeNaN();
    expect(sumInIndexOrder([1, NaN, 3])).toBeNaN();
    expect(sumInTotalOrder([1, NaN, 3])).toBeNaN();
  });

  test('a reduction of zeros returns +0', () => {
    expect(Object.is(sumInIndexOrder([-0, -0]), -0)).toBe(false);
    expect(Object.is(sumInTotalOrder([-0, -0]), -0)).toBe(false);
    expect(Object.is(minInAnyOrder([-0, -0]), -0)).toBe(false);
    expect(Object.is(maxInAnyOrder([-0, -0]), -0)).toBe(false);
  });

  test('an empty sum is +0', () => {
    expect(sumInIndexOrder([])).toBe(0);
    expect(sumInTotalOrder([])).toBe(0);
  });
});

describe('the total order', () => {
  test('orders the two zeros and puts NaN last', () => {
    expect(compareNumbers(-0, 0)).toBe(-1);
    expect(compareNumbers(0, -0)).toBe(1);
    expect(compareNumbers(-0, -0)).toBe(0);
    expect(compareNumbers(NaN, NaN)).toBe(0);
    expect(compareNumbers(NaN, Infinity)).toBe(1);
    expect(compareNumbers(Infinity, NaN)).toBe(-1);
    expect(compareNumbers(-Infinity, Infinity)).toBe(-1);
  });

  test('is antisymmetric and total', () => {
    const values = [-Infinity, -1, -0, 0, 1, Infinity, NaN, 5e-324, -5e-324];
    for (const a of values) {
      for (const b of values) {
        // Summed rather than negated: -0 and +0 are different values to `toBe`, and a comparison
        // that returns either would still be antisymmetric here.
        expect(compareNumbers(a, b) + compareNumbers(b, a)).toBe(0);
        expect([-1, 0, 1]).toContain(compareNumbers(a, b));
      }
    }
  });
});

describe('sorting', () => {
  test('sorting numbers depends only on the multiset', () => {
    const values = [3, -1, 4, -1, 5, -9, 2, 6, 0, -0, NaN, Infinity, -Infinity];
    const expected = sortNumbers(values);
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(sortNumbers(shuffled(values, seed))).toEqual(expected);
    }
    expect(isSorted(expected)).toBe(true);
  });

  test('sorting does not mutate its input', () => {
    const values = [3, 1, 2];
    sortNumbers(values);
    expect(values).toEqual([3, 1, 2]);
  });

  test('a larger sort is stable in the only sense that matters: the output is unique', () => {
    const values = Array.from({length: 512}, (_unused, index) => ((index * 2654435761) % 1000) - 500);
    const expected = sortNumbers(values);
    for (const seed of [7, 8, 9]) expect(sortNumbers(shuffled(values, seed))).toEqual(expected);
  });

  test('sortByKeys orders by the key tuple', () => {
    const items = [
      {id: 'c', priority: 1, level: 2},
      {id: 'a', priority: 2, level: 1},
      {id: 'b', priority: 1, level: 1},
    ];
    const ordered = sortByKeys(items, item => [item.priority, item.level]);
    expect(ordered.map(item => item.id)).toEqual(['b', 'c', 'a']);
  });

  test('sortByKeys does not depend on the order the items arrived in', () => {
    const items = Array.from({length: 128}, (_unused, index) => ({id: index, key: (index * 37) % 128}));
    const expected = sortByKeys(items, item => [item.key]);
    for (const seed of [1, 2, 3]) {
      expect(sortByKeys(shuffled(items, seed), item => [item.key])).toEqual(expected);
    }
  });

  test('sortByKeys refuses a tie rather than letting arrival order decide', () => {
    const items = [
      {id: 'a', key: 1},
      {id: 'b', key: 1},
    ];
    expect(() => sortByKeys(items, item => [item.key])).toThrow(/equal keys/);
  });

  test('sortByKeys accepts an empty and a single-item list', () => {
    expect(sortByKeys([], () => [0])).toEqual([]);
    expect(sortByKeys([{id: 1}], () => [0])).toEqual([{id: 1}]);
  });

  test('keys of different lengths are ordered, not treated as equal', () => {
    const items = [{id: 'long', key: [1, 0]}, {id: 'short', key: [1]}];
    expect(sortByKeys(items, item => item.key).map(item => item.id)).toEqual(['short', 'long']);
  });
});
