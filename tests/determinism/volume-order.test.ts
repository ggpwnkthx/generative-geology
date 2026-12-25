// Bricks, digs and volume samples do not depend on what was asked before, or in which order.
import {describe, expect, test} from 'bun:test';
import {
  BRICK_CHANNELS,
  VOLUME_CHANNELS,
  brickAt,
  hashProduct,
  requestBrick,
  sampleVolumeBatch,
  type BrickId,
  type DigOperation,
  type Vec3,
  type VolumeContext,
  type VolumeEdits,
} from '@planet/core';
import {alongPath, at, dig, tunnelDigs, tunnelPath, volumeContext} from '../fixtures/slice/digging.ts';
import {randomSequence} from '../partition/helpers.ts';

const context = volumeContext();
const {parameters} = context.planet;
const {edits} = dig(context, [...tunnelDigs('Joining shaft'), ...tunnelDigs('Edge tunnel').slice(30, 50)]);
const BRICKS: readonly BrickId[] = [
  at(0.86, 45, 218.6),
  at(0.86, 45.0002, 226),
  at(0.8602698, 45.001529, 232),
  at(0.8602248, 45.0017988, 196.5),
  at(0.8602518, 45.0016639, 208),
].map(point => brickAt(point, parameters));

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

const hash = (id: BrickId, using: VolumeContext): string => hashProduct(requestBrick(id, BRICK_CHANNELS, using));

describe('bricks', () => {
  const expected = new Map(BRICKS.map(id => [id, hash(id, {...context, edits})]));

  test('hash the same in any order, with a store, without one, and with one that forgets', () => {
    const random = randomSequence(81);
    const kept = new Map(context.naturalBricks);
    const forgetful = {
      get: (id: string) => (random() < 0.5 ? undefined : kept.get(id)),
      set: (id: string, brick: Parameters<typeof kept.set>[1]) => kept.set(id, brick),
    };
    const {naturalBricks: _store, ...bare} = context;
    for (const using of [bare, {...bare, naturalBricks: forgetful}, volumeContext()]) {
      for (const id of shuffled(BRICKS, random)) expect(hash(id, {...using, edits})).toBe(expected.get(id)!);
    }
  });

  test('hash the same whatever the order of the digs, once the same water stands in them', () => {
    const random = randomSequence(82);
    for (let round = 0; round < 3; round++) {
      const order = shuffled(edits.digs.map((_, i) => i), random);
      const digs: DigOperation[] = order.map(i => edits.digs[i]!);
      const bodies = edits.bodies.map(body => ({...body, digs: order.flatMap((i, now) => (body.digs.includes(i) ? [now] : []))}));
      for (const id of BRICKS) expect(hash(id, {...context, edits: {digs, bodies}})).toBe(expected.get(id)!);
    }
  });

  test('carry a channel’s values whether or not the others were asked for', () => {
    const using = {...context, edits};
    const all = requestBrick(BRICKS[3]!, BRICK_CHANNELS, using);
    for (const channel of BRICK_CHANNELS as readonly ('density' | 'material' | 'fluid')[]) {
      expect(Bun.deepEquals(requestBrick(BRICKS[3]!, [channel], using)[channel], all[channel])).toBe(true);
    }
  });
});

test('a tunnel dug in any order ends in the same bricks and the same body', () => {
  const digs = tunnelDigs('Joining shaft');
  const random = randomSequence(83);
  const last = (state: VolumeEdits): unknown => {
    expect(state.bodies).toHaveLength(1);
    const {fluid, levelMeters, volumeM3, networks} = state.bodies[0]!;
    return {fluid, levelMeters, volumeM3, networks, bricks: BRICKS.slice(2).map(id => hash(id, {...context, edits: state}))};
  };
  const forward = last(dig(context, digs).edits);
  for (let round = 0; round < 2; round++) expect(last(dig(context, shuffled(digs, random)).edits)).toEqual(forward);
}, 30_000);

test('points have the same value alone, in a batch and in a shuffled batch', () => {
  const random = randomSequence(84);
  const using = {...context, edits};
  const points: Vec3[] = [...alongPath(tunnelPath('Edge tunnel'), 4), ...alongPath(tunnelPath('Joining shaft'), 2), at(-30, 100, 5), at(2.62, 45.5, 320)];
  const batch = sampleVolumeBatch(points, VOLUME_CHANNELS, using);
  const order = shuffled(points.map((_, i) => i), random);
  const mixed = sampleVolumeBatch(order.map(i => points[i]!), VOLUME_CHANNELS, using);
  for (const channel of VOLUME_CHANNELS) {
    order.forEach((i, now) => expect(mixed[channel]![now]).toBe(batch[channel]![i]!));
    points.forEach((point, i) => expect(sampleVolumeBatch([point], [channel], using)[channel]![0]).toBe(batch[channel]![i]!));
  }
});
