// The brick lattice: exact ownership, extreme coordinates, and adjacency that takes no notice of
// the cube faces.
import {describe, expect, test} from 'bun:test';
import {
  DEV_PARAMETERS,
  FACE_FRAMES,
  MAX_BRICK_INDEX,
  MIN_BRICK_INDEX,
  RELEASE_PARAMETERS,
  brickAt,
  brickCenter,
  brickHalo,
  brickIdFromString,
  brickIdToString,
  brickMeters,
  brickNeighbors,
  brickOffset,
  brickOrigin,
  faceOf,
  packBrickId,
  unpackBrickId,
  type BrickId,
  type Vec3,
} from '@planet/core';
import {CUBE_CORNERS, CUBE_EDGES, RADIUS, randomDirection, randomSequence, stepUlps} from './helpers.ts';

const SIZE = RELEASE_PARAMETERS;
const METERS = 16;

/**
 * Test extremes, not numbers of the plan: it states no terrain amplitude yet. They are ten times
 * Everest's height and ten times the depth of the Mariana Trench, so any later limit is inside.
 */
const HIGHEST_TERRAIN = 90_000;
const DEEPEST_CAVE = -110_000;

function scale(v: Vec3, factor: number): Vec3 {
  return {x: v.x * factor, y: v.y * factor, z: v.z * factor};
}

function unit(v: Vec3): Vec3 {
  return scale(v, 1 / Math.hypot(v.x, v.y, v.z));
}

describe('position to brick and back', () => {
  test('both profiles use the 16 m brick of the plan', () => {
    expect(brickMeters(RELEASE_PARAMETERS)).toBe(METERS);
    expect(brickMeters(DEV_PARAMETERS)).toBe(METERS);
    expect(() => brickMeters({brickVoxels: 0, voxelMeters: 0.5})).toThrow(RangeError);
    expect(() => brickMeters({brickVoxels: 32, voxelMeters: NaN})).toThrow(RangeError);
  });

  test('a brick owns its centre and its low corner, and the corner is exact', () => {
    const random = randomSequence(40);
    for (let i = 0; i < 5_000; i++) {
      const index = (): number => Math.floor(random() * 2 ** 20) + MIN_BRICK_INDEX;
      const id = {level: 0, i: index(), j: index(), k: index()};
      expect(brickAt(brickCenter(id, SIZE), SIZE)).toEqual(id);
      expect(brickAt(brickOrigin(id, SIZE), SIZE)).toEqual(id);
      expect(brickOrigin(id, SIZE)).toEqual({x: id.i * METERS, y: id.j * METERS, z: id.k * METERS});
    }
  });

  test('a boundary belongs to the brick above it, to the last ulp', () => {
    // No tolerance: with a power-of-two size the division and the floor are exact. (Only below
    // 1e-306 m does the division underflow, so that is the smallest step below zero worth taking.)
    for (const index of [MIN_BRICK_INDEX + 1, -398_187, -1, 0, 1, 398_187, MAX_BRICK_INDEX]) {
      const boundary = index * METERS;
      expect(brickAt({x: boundary, y: 0, z: 0}, SIZE).i).toBe(index);
      const above = index < 0 ? stepUlps(boundary, -1) : stepUlps(boundary, 1);
      const below = index === 0 ? -1e-300 : index < 0 ? stepUlps(boundary, 1) : stepUlps(boundary, -1);
      expect(brickAt({x: above, y: 0, z: 0}, SIZE).i).toBe(index);
      expect(brickAt({x: below, y: 0, z: 0}, SIZE).i).toBe(index - 1);
    }
  });

  test('a negative zero position gives an ordinary zero index', () => {
    const id = brickAt({x: -0, y: -0, z: -0}, SIZE);
    for (const index of [id.i, id.j, id.k]) expect(Object.is(index, 0)).toBe(true);
    const origin = brickOrigin(id, SIZE);
    expect(Object.is(origin.x, 0)).toBe(true);
  });

  test('refuses positions the lattice cannot name', () => {
    for (const x of [NaN, Infinity, (MAX_BRICK_INDEX + 1) * METERS, MIN_BRICK_INDEX * METERS - 1]) {
      expect(() => brickAt({x, y: 0, z: 0}, SIZE)).toThrow(RangeError);
    }
  });
});

describe('extreme coordinates', () => {
  test('the highest terrain and the deepest cave pack and unpack, everywhere on the planet', () => {
    const random = randomSequence(41);
    const directions = [
      ...FACE_FRAMES.map(frame => frame.normal),
      ...CUBE_EDGES.map(({faces}) => {
        const [a, b] = [FACE_FRAMES[faces[0]]!.normal, FACE_FRAMES[faces[1]]!.normal];
        return unit({x: a.x + b.x, y: a.y + b.y, z: a.z + b.z});
      }),
      ...CUBE_CORNERS.map(corner => unit(corner.signs)),
      ...Array.from({length: 500}, () => randomDirection(random)),
    ];
    let largest = 0;
    for (const direction of directions) {
      for (const height of [HIGHEST_TERRAIN, 0, DEEPEST_CAVE]) {
        const position = scale(direction, RADIUS + height);
        const id = brickAt(position, SIZE);
        expect(unpackBrickId(packBrickId(id))).toEqual(id);
        expect(brickIdFromString(brickIdToString(id))).toEqual(id);
        expect(packBrickId(id) < 1n << 60n).toBe(true);
        const origin = brickOrigin(id, SIZE);
        for (const axis of ['x', 'y', 'z'] as const) {
          const inside = position[axis] - origin[axis];
          expect(inside >= 0 && inside < METERS).toBe(true);
        }
        largest = Math.max(largest, Math.abs(id.i), Math.abs(id.j), Math.abs(id.k));
        // The halo of an extreme brick exists too.
        expect(brickHalo(id).length).toBe(26);
      }
    }
    // Along an axis, where a coordinate is largest: 6,461 km is brick 403,812 of 524,287.
    expect(largest).toBe(Math.floor((RADIUS + HIGHEST_TERRAIN) / METERS) + 1);
  });

  test('19 bits would not do: the axis needs its 20th, the sign', () => {
    expect(RADIUS / METERS).toBeGreaterThan(2 ** 18);
    expect(RADIUS / METERS).toBeLessThan(2 ** 19);
  });
});

describe('neighbours', () => {
  test('six share a side, twenty-six touch, and each relation goes both ways', () => {
    const id = {level: 0, i: -1, j: 0, k: 398_187};
    const sides = brickNeighbors(id);
    expect(sides).toEqual([
      {level: 0, i: 0, j: 0, k: 398_187},
      {level: 0, i: -2, j: 0, k: 398_187},
      {level: 0, i: -1, j: 1, k: 398_187},
      {level: 0, i: -1, j: -1, k: 398_187},
      {level: 0, i: -1, j: 0, k: 398_188},
      {level: 0, i: -1, j: 0, k: 398_186},
    ]);
    const halo = brickHalo(id);
    expect(new Set(halo.map(brickIdToString)).size).toBe(26);
    expect(halo.map(packBrickId)).toEqual(halo.map(packBrickId).sort((a, b) => (a < b ? -1 : 1)));
    for (const side of sides) {
      expect(halo).toContainEqual(side);
      expect(brickNeighbors(side)).toContainEqual(id);
    }
    for (const other of halo) expect(brickHalo(other)).toContainEqual(id);
  });

  test('across every cube edge and corner the lattice carries on without a seam', () => {
    // Walk along a straight line that crosses the edge at the surface. Consecutive bricks must be
    // neighbours at every step, including the one where the face changes.
    const lines = [
      ...CUBE_EDGES.map(({faces, along}) => {
        const [a, b] = [FACE_FRAMES[faces[0]]!.normal, FACE_FRAMES[faces[1]]!.normal];
        return {
          centre: unit({x: a.x + b.x + along.x * 0.3, y: a.y + b.y + along.y * 0.3, z: a.z + b.z + along.z * 0.3}),
          heading: unit({x: b.x - a.x, y: b.y - a.y, z: b.z - a.z}),
        };
      }),
      ...CUBE_CORNERS.map(({signs}) => ({
        centre: unit(signs),
        heading: unit({x: signs.x, y: -signs.y, z: 0}),
      })),
    ];
    expect(lines.length).toBe(20);
    for (const {centre, heading} of lines) {
      const faces = new Set<number>();
      let previous: BrickId | null = null;
      for (let step = -200; step <= 200; step++) {
        const position = {
          x: centre.x * RADIUS + heading.x * step,
          y: centre.y * RADIUS + heading.y * step,
          z: centre.z * RADIUS + heading.z * step,
        };
        faces.add(faceOf(position));
        const id = brickAt(position, SIZE);
        if (previous !== null && brickIdToString(previous) !== brickIdToString(id)) {
          expect(brickHalo(previous)).toContainEqual(id);
        }
        previous = id;
      }
      expect(faces.size).toBeGreaterThanOrEqual(2);
    }
  });

  test('stepping off the lattice is an error, not a wrapped index', () => {
    const last = {level: 0, i: MAX_BRICK_INDEX, j: 0, k: 0};
    expect(() => brickOffset(last, 1, 0, 0)).toThrow(RangeError);
    expect(() => brickNeighbors(last)).toThrow(RangeError);
    expect(() => brickOffset({...last, level: 1}, -1, 0, 0)).toThrow(RangeError);
    expect(brickOffset(last, -1, 2, -3)).toEqual({level: 0, i: MAX_BRICK_INDEX - 1, j: 2, k: -3});
  });
});
