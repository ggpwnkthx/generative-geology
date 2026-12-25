// A value of the surface does not depend on what else is asked for with it, or in which order.
//
// That a patch does not depend on what a cache holds is in cache-independence.test.ts, and that
// refinements do not depend on their order in tests/drainage/domain-join.test.ts.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  heightBounds,
  requestPatch,
  sampleSurfaceBatch,
  type PatchId,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {line, place, sliceContext} from '../fixtures/slice/places.ts';
import {randomSequence, shuffled} from '../partition/helpers.ts';

/** A patch at the gorge, of the finest level and of one that covers a kilometre. */
const [FINEST, KILOMETRE] = [17, 14].map(level => cellAt(place(0.86, 45.001), level)) as [PatchId, PatchId];

const warm = sliceContext();

describe('patches', () => {
  test('carry a channel’s values whether or not the other was asked for', () => {
    const id = FINEST;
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

test('bounds do not change when the ground inside them is generated', () => {
  const planet = openSlice();
  const id = KILOMETRE;
  const context = sliceContext();
  const before = heightBounds(id, {...context, planet});
  requestPatch(id, ['height'], context);
  expect(heightBounds(id, context)).toEqual(before);
});
