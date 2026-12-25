// The volume: it meets the authoritative surface at the ground, and bricks are samples of it.
import {describe, expect, test} from 'bun:test';
import {
  BRICK_CHANNELS,
  BRICK_LEVEL,
  DENSITY_STEPS,
  MATERIAL_NAMES,
  brickAt,
  brickBounds,
  cavityBricks,
  materialCode,
  requestBrick,
  sampleSurfaceBatch,
  sampleVolumeBatch,
  scaleVector,
  voxelBlock,
  type BrickId,
  type Vec3,
} from '@planet/core';
import {ESTIMATE_ERROR_METERS, authoritativeGround} from '../../src/core/terrain/volume/ground.ts';
import {at, dig, names, tunnelDigs, volumeContext, voxelCentres} from '../fixtures/slice/digging.ts';
import {line, place} from '../fixtures/slice/places.ts';
import {RADIUS, randomSequence} from '../partition/helpers.ts';

const context = volumeContext();
const {parameters} = context.planet;
const edge = parameters.brickVoxels;

const heightsAt = (points: readonly Vec3[]): Float64Array => sampleSurfaceBatch(points, ['height'], context).height!;
/** The brick that holds the ground at a place, or a place some metres above or below it. */
const groundBrick = (latitude: number, longitude: number, offset = 0): BrickId => {
  const direction = place(latitude, longitude);
  return brickAt(scaleVector(direction, RADIUS + heightsAt([direction])[0]! + offset), parameters);
};

const GROUND: readonly (readonly [string, BrickId])[] = [
  ['the river’s channel', groundBrick(0.86, 44.9961, 4)],
  ['the wall of the gorge, on the cube edge', groundBrick(0.86, 45)],
  ['the mouth of the cave', groundBrick(0.86, 45.00045)],
  ['the mountains', groundBrick(3.9, 44.4)],
  ['the shore', groundBrick(-0.44, 45.2)],
  ['the vein’s outcrop', groundBrick(2.62, 45.5)],
];

describe('at the ground', () => {
  test('a place is solid exactly up to the authoritative height, to the micrometre', () => {
    const directions = [...line([0.84, 44.98], [0.85, 45.02], 60), ...line([-0.5, 45.1], [4, 45.2], 60)];
    const heights = heightsAt(directions);
    const points = directions.flatMap((d, i) => [1e-6, -1e-6].map(e => scaleVector(d, RADIUS + heights[i]! + e)));
    const {density, material} = sampleVolumeBatch(points, ['density', 'material'], context);
    for (let i = 0; i < directions.length; i++) {
      expect(density![2 * i]!).toBeLessThan(0.5);
      expect(material![2 * i]).toBe(0);
      expect(density![2 * i + 1]!).toBeGreaterThanOrEqual(0.5);
      expect(material![2 * i + 1]).not.toBe(0);
    }
  });

  test('the volume just below holds the material the surface shows, sediment under water too', () => {
    const directions = [...line([0.86, 44.99], [0.86, 45.0002], 80), ...line([-0.6, 45.1], [4, 45.2], 80)];
    const {height, material} = sampleSurfaceBatch(directions, ['height', 'material'], context);
    const below = directions.map((d, i) => scaleVector(d, RADIUS + height![i]! - 1e-6));
    expect([...sampleVolumeBatch(below, ['material'], context).material!]).toEqual([...material!]);
    expect(material!).toContain(materialCode('sediment'));
  });

  test('the surface is open where the cave meets it, and the rock is open there too', () => {
    const directions = line([0.86, 45.0002], [0.86, 45.0007], 200);
    const {height, material} = sampleSurfaceBatch(directions, ['height', 'material'], context);
    const open = [...material!].map(code => MATERIAL_NAMES[code] === 'void');
    expect(open.filter(Boolean).length).toBeGreaterThan(10);
    const below = directions.map((d, i) => scaleVector(d, RADIUS + height![i]! - 1e-6));
    expect([...sampleVolumeBatch(below, ['cavity'], context).cavity!].map(Boolean)).toEqual(open);
  });

  test('water stands on the bed of the river and of the sea, and nowhere else', () => {
    for (const [latitude, longitude, wet] of [[0.86, 44.9961, true], [-0.7, 45.1, true], [3.9, 44.4, false]] as const) {
      const direction = place(latitude, longitude);
      const bed = heightsAt([direction])[0]!;
      const points = [0.01, 500].map(e => scaleVector(direction, RADIUS + bed + e));
      const {fluid, cavity} = sampleVolumeBatch(points, ['fluid', 'cavity'], context);
      expect([...fluid!]).toEqual([wet ? 1 : 0, 0]);
      expect([...cavity!]).toEqual([0, 0]);
    }
  });
});

describe('a brick', () => {
  test.each(GROUND)('holds the volume at its voxel centres, at %s', (_where, id) => {
    const brick = requestBrick(id, BRICK_CHANNELS, context);
    expect(brick.edge).toBe(32);
    const samples = sampleVolumeBatch(voxelCentres(id, context), ['density', 'material', 'fluid'], context);
    // Compared as buffers: a list of 32,768 differences helps nobody.
    expect(Bun.deepEquals([brick.density, brick.material, brick.fluid], [samples.density, samples.material, samples.fluid])).toBe(true);
    // It is worth comparing only where the ground passes through.
    expect(new Set(brick.density).size).toBeGreaterThan(10);
    for (const density of brick.density!) expect(Number.isInteger(density * DENSITY_STEPS)).toBe(true);
  });

  test('has material exactly where it is solid, and fluid only where it is not', () => {
    for (const [, id] of GROUND) {
      const {density, material, fluid} = requestBrick(id, BRICK_CHANNELS, context);
      expect(density!.every((d, i) => d >= 0.5 === material![i]! > 0 && (d < 0.5 || fluid![i] === 0))).toBe(true);
    }
  });

  test('estimates the ground between lattice corners far better than the margin it allows', () => {
    const random = randomSequence(61);
    let worst = 0;
    for (const [latitude, longitude] of [[0.86, 45], [0.86, 44.9965], [3.9, 44.4], [-0.44, 45.2], [2.65, 45.6], [1.8, 45]] as const) {
      const middle = at(latitude, longitude, 0);
      const ground = authoritativeGround(context, middle, 200);
      const height = (x: number, y: number, z: number): number => {
        const scale = RADIUS / Math.hypot(x, y, z);
        return ground(x * scale, y * scale, z * scale).height;
      };
      for (let n = 0; n < 400; n++) {
        const [i, j, k] = [middle.x, middle.y, middle.z].map(c => Math.floor((c + (random() - 0.5) * 150) / 2) * 2);
        const [u, v, w] = [random(), random(), random()];
        let estimate = 0;
        for (let c = 0; c < 8; c++) {
          const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
          const weight = (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w);
          estimate += weight * height(i! + 2 * a, j! + 2 * b, k! + 2 * d);
        }
        worst = Math.max(worst, Math.abs(estimate - height(i! + 2 * u, j! + 2 * v, k! + 2 * w)));
      }
    }
    expect(worst).toBeGreaterThan(0.01);
    expect(worst).toBeLessThan(ESTIMATE_ERROR_METERS / 1.5);
  });
});

describe('neighbouring bricks', () => {
  /** Checks a brick's margin against the neighbour that owns each voxel of it. */
  const expectSharedVoxels = (id: BrickId, using = context): void => {
    const margin = 2;
    const block = voxelBlock(id, margin, using);
    expect(block.side).toBe(edge + 2 * margin);
    const owners = new Map<string, ReturnType<typeof requestBrick>>();
    let differing = 0;
    for (let index = 0; index < block.side ** 3; index++) {
      const voxel = [index % block.side, Math.floor(index / block.side) % block.side, Math.floor(index / block.side ** 2)];
      const step = voxel.map(c => Math.floor((c - margin) / edge));
      const key = step.join();
      let owner = owners.get(key);
      if (owner === undefined) {
        const [i, j, k] = [id.i + step[0]!, id.j + step[1]!, id.k + step[2]!];
        owner = requestBrick({level: BRICK_LEVEL, i, j, k}, BRICK_CHANNELS, using);
        owners.set(key, owner);
      }
      const [a, b, c] = voxel.map(v => (v - margin + edge) % edge);
      const theirs = (c! * edge + b!) * edge + a!;
      if (
        owner.density![theirs] !== block.density[index] ||
        owner.material![theirs] !== block.material[index] ||
        owner.fluid![theirs] !== block.fluid[index]
      ) {
        differing++;
      }
    }
    expect(owners.size).toBe(27);
    expect(differing).toBe(0);
  };

  test.each(GROUND.slice(0, 3))('agree on every voxel they share, at %s', (_where, id) => expectSharedVoxels(id));

  test('agree on them in a dug tunnel under the cube edge as well', () => {
    const {edits} = dig(context, tunnelDigs('Edge tunnel').slice(20, 60));
    expectSharedVoxels(brickAt(at(0.86, 45, 218.6), parameters), {...context, edits});
  });
});

test('cavity bricks are listed without generating any, and none that a cavity opens is missing', () => {
  const around = brickBounds(context.planet, brickAt(at(0.8602, 45.0013, 215), parameters));
  const listed = cavityBricks({...around, radiusMeters: 200, lowMeters: 150, highMeters: 260}, context.planet);
  const found = new Set(names(listed));
  expect(found.size).toBe(listed.length);
  const cavities = new Set<string>();
  // Places along the passages and out to their walls.
  for (const {links} of context.planet.deposits.slice(1)) {
    for (const {from, to, lowMeters, highMeters, widthMeters} of links) {
      const elevation = (lowMeters + highMeters) / 2;
      for (let t = 0; t <= 20; t++) {
        for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
          const mix = (a: number, b: number, d: number): number => (a + ((b - a) * t) / 20) * (1 + elevation / RADIUS) + d * widthMeters;
          const point = {x: mix(from.x, to.x, dx), y: mix(from.y, to.y, dy), z: mix(from.z, to.z, dz)};
          if (sampleVolumeBatch([point], ['cavity'], context).cavity![0] === 1) names([brickAt(point, parameters)]).forEach(n => cavities.add(n));
        }
      }
    }
  }
  expect(cavities.size).toBeGreaterThan(20);
  for (const name of cavities) expect(found.has(name)).toBe(true);
});
