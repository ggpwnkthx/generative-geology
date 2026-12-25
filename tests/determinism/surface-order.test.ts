// The surface does not depend on what was asked before, in which order, or by whom.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  hashProduct,
  heightBounds,
  refineDomain,
  refineSubBasin,
  requestPatch,
  sampleSurfaceBatch,
  subBasinAt,
  subBasinIdToString,
  surfaceContext,
  type PatchId,
  type RefinementStore,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {LOWLAND, UPLAND, line, place, sliceContext} from '../fixtures/slice/places.ts';
import {randomSequence} from '../partition/helpers.ts';

/** Patches of every tier around the gorge, the join of the domains and the shore. */
const PATCHES: readonly PatchId[] = [
  cellAt(place(0.86, 44.999), 5),
  cellAt(place(0.86, 45.001), 6),
  cellAt(place(1.8, 45), 7),
  cellAt(place(0.86, 44.999), 11),
  cellAt(place(0.86, 45.001), 14),
  cellAt(place(1.8, 45), 12),
  cellAt(place(-0.45, 45.02), 13),
  cellAt(place(0.86, 45.001), 17),
];

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

const warm = sliceContext();
const expected = new Map(PATCHES.map(id => [JSON.stringify(id), hashProduct(requestPatch(id, ['height', 'material'], warm))]));

describe('patches', () => {
  test('hash the same in any order, with a store that forgets at random', () => {
    const random = randomSequence(51);
    for (let round = 0; round < 3; round++) {
      const kept = new Map(warm.store);
      const forgetful: RefinementStore = {
        get: id => (random() < 0.15 ? undefined : kept.get(id)),
        set: (id, value) => kept.set(id, value),
      };
      const context = surfaceContext(openSlice(), forgetful);
      for (const id of shuffled(PATCHES, random)) {
        expect(hashProduct(requestPatch(id, ['material', 'height'], context))).toBe(expected.get(JSON.stringify(id))!);
      }
    }
  }, 60_000);

  test('hash the same with empty caches as after everything around them is refined', () => {
    for (const id of [PATCHES[4]!, PATCHES[5]!]) {
      const cold = surfaceContext(openSlice());
      expect(hashProduct(requestPatch(id, ['height', 'material'], cold))).toBe(expected.get(JSON.stringify(id))!);
    }
  }, 60_000);

  test('carry a channel’s values whether or not the other was asked for', () => {
    const id = PATCHES[7]!;
    const both = requestPatch(id, ['height', 'material'], warm);
    expect(requestPatch(id, ['height'], warm)).toEqual({...both, channels: ['height'], material: null});
    expect(requestPatch(id, ['material'], warm)).toEqual({...both, channels: ['material'], height: null, coarserEdges: null});
  });
});

describe('points', () => {
  test('have the same value alone, in a batch, and in a shuffled batch', () => {
    const random = randomSequence(52);
    const points = [...line([0.84, 44.98], [0.88, 45.02], 40), ...line([-0.46, 45.01], [-0.44, 45.03], 10), place(-30, 100)];
    const batch = sampleSurfaceBatch(points, ['height'], warm).height!;
    const order = shuffled(points.map((_, i) => i), random);
    const mixed = sampleSurfaceBatch(order.map(i => points[i]!), ['height'], warm).height!;
    order.forEach((i, at) => expect(mixed[at]).toBe(batch[i]));
    points.forEach((point, i) => expect(sampleSurfaceBatch([point], ['height'], warm).height![0]).toBe(batch[i]));
  });

  test('take their direction, not their length', () => {
    const {x, y, z} = place(0.86, 45.001);
    const far = {x: 8 * x, y: 8 * y, z: 8 * z};
    expect(sampleSurfaceBatch([far], ['height'], warm)).toEqual(sampleSurfaceBatch([{x, y, z}], ['height'], warm));
  });
});

test('domains and sub-basins refine to the same bits in either order', () => {
  const planet = openSlice();
  const lowlandFirst = refineDomain(planet, LOWLAND);
  const uplandSecond = refineDomain(planet, UPLAND);
  expect(Bun.deepEquals(uplandSecond, warm.refinements.domain(UPLAND), true)).toBe(true);
  expect(Bun.deepEquals(lowlandFirst, warm.refinements.domain(LOWLAND), true)).toBe(true);
  const ids = [place(0.86, 45), place(0.8, 44.9)].map(point => subBasinAt(planet, warm.refinements, point)!);
  expect(subBasinIdToString(ids[0]!)).not.toBe(subBasinIdToString(ids[1]!));
  const forward = ids.map(id => refineSubBasin(planet, id, lowlandFirst));
  const backward = [...ids].reverse().map(id => refineSubBasin(planet, id, lowlandFirst)).reverse();
  expect(Bun.deepEquals(forward, backward, true)).toBe(true);
});

test('bounds do not change when the ground inside them is generated', () => {
  const planet = openSlice();
  const id = PATCHES[4]!;
  const context = sliceContext();
  const before = heightBounds(id, {...context, planet});
  requestPatch(id, ['height'], context);
  expect(heightBounds(id, context)).toEqual(before);
});
