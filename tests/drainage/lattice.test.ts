// The sample lattice and the smooth values between its samples, away from any geology.
import {describe, expect, test} from 'bun:test';
import {
  KERNEL_CELLS,
  KERNEL_SPACINGS,
  cellAt,
  cellNeighbor,
  cellPoint,
  foldedKey,
  interpolate,
  latticeSamples,
  routeWater,
  splitCatchments,
  type EdgeDirection,
  type PatchId,
} from '@planet/core';
import {FACE_FRAMES} from '@planet/core';
import {RADIUS, randomSequence} from '../partition/helpers.ts';

const LEVEL = 6;
const SIDE = 1 << LEVEL;

/** Walks from a cell on a face by single steps, turning with the axes at an edge. */
function walk(start: PatchId, direction: EdgeDirection, steps: number): PatchId {
  const order: EdgeDirection[] = ['e', 'n', 'w', 's'];
  let at = start;
  let heading = direction;
  for (let i = 0; i < steps; i++) {
    const next = cellNeighbor(at, heading);
    if (next.kind !== 'cell') throw new Error('an edge neighbour always exists');
    heading = order[(order.indexOf(heading) + next.turns) % 4]!;
    at = next.id;
  }
  return at;
}

test('a cell past an edge is the one that single steps lead to', () => {
  for (let face = 0; face < 6; face++) {
    for (const along of [0, 5, 31, SIDE - 1]) {
      for (let beyond = 1; beyond <= KERNEL_CELLS; beyond++) {
        const cases: [number, number, PatchId, EdgeDirection][] = [
          [SIDE - 1 + beyond, along, {face, level: LEVEL, x: SIDE - 1, y: along}, 'e'],
          [-beyond, along, {face, level: LEVEL, x: 0, y: along}, 'w'],
          [along, SIDE - 1 + beyond, {face, level: LEVEL, x: along, y: SIDE - 1}, 'n'],
          [along, -beyond, {face, level: LEVEL, x: along, y: 0}, 's'],
        ];
        for (const [x, y, start, direction] of cases) {
          const id = walk(start, direction, beyond);
          expect(foldedKey(SIDE, face, x, y)).toBe((id.face * SIDE + id.x) * SIDE + id.y);
        }
      }
    }
    expect(foldedKey(SIDE, face, -1, -1)).toBe(-1);
  }
});

/** Every cell of the planet at the level. */
const ALL = latticeSamples(
  LEVEL,
  Array.from({length: FACE_FRAMES.length * SIDE * SIDE}, (_, key) => key),
  RADIUS,
);

test('no sample in reach lies outside the cells that are looked at', () => {
  const random = randomSequence(11);
  const reach = KERNEL_SPACINGS * ALL.spacing;
  for (let i = 0; i < 300; i++) {
    const cell = {face: i % 6, level: LEVEL, x: Math.floor(random() * SIDE), y: Math.floor(random() * SIDE)};
    // A third of the points in the most distorted place, a corner of the face.
    if (i % 3 === 0) Object.assign(cell, {x: Math.floor(random() * 4), y: Math.floor(random() * 4)});
    const p = cellPoint(cell, random(), random());
    const looked = new Set<number>();
    for (let dx = -KERNEL_CELLS; dx <= KERNEL_CELLS; dx++) {
      for (let dy = -KERNEL_CELLS; dy <= KERNEL_CELLS; dy++) {
        looked.add(foldedKey(SIDE, cell.face, cell.x + dx, cell.y + dy));
      }
    }
    for (let key = 0; key < ALL.count; key++) {
      const dx = ALL.position[3 * key]! - p.x * RADIUS;
      const dy = ALL.position[3 * key + 1]! - p.y * RADIUS;
      const dz = ALL.position[3 * key + 2]! - p.z * RADIUS;
      if (dx * dx + dy * dy + dz * dz < reach * reach && !looked.has(key)) {
        throw new Error(`sample ${key} is in reach of ${JSON.stringify(cell)} but not looked at`);
      }
    }
  }
});

test('interpolation stays in range, keeps constants, and does not jump at cells, edges or diagonals', () => {
  const random = randomSequence(12);
  const values = Float64Array.from({length: ALL.count}, () => random() * 100);
  const constant = new Float64Array(ALL.count).fill(7);
  const at = (field: Float64Array, x: number, y: number, z: number): number => {
    const cell = cellAt({x, y, z}, LEVEL);
    return interpolate(ALL, field, cell.face, cell.x, cell.y, x, y, z);
  };
  let largest = 0;
  for (let i = 0; i < 4000; i++) {
    // Points on cell borders, a fifth of them on the edge of the face, stepped across.
    const x = i % 5 === 0 ? 0 : Math.floor(random() * SIDE);
    const p = cellPoint({face: i % 6, level: LEVEL, x, y: Math.floor(random() * SIDE)}, 0, random());
    const step = 1e-9;
    const [px, py, pz] = [p.x * RADIUS, p.y * RADIUS, p.z * RADIUS];
    const value = at(values, px, py, pz);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(100);
    expect(Math.abs(at(constant, px, py, pz) - 7)).toBeLessThan(1e-12);
    for (const [dx, dy, dz] of [[step, -step, step], [-step, step, -step]] as const) {
      const jump = Math.abs(at(values, px + dx * RADIUS, py + dy * RADIUS, pz + dz * RADIUS) - value);
      if (jump > largest) largest = jump;
    }
  }
  // 11 mm over cells 144 km wide, on values up to 100: anything visible would be a jump.
  expect(largest).toBeLessThan(1e-3);
});

describe('routing', () => {
  // A 12 × 12 bowl with a hollow, as plain arrays.
  const size = 12;
  const random = randomSequence(13);
  const height = Float64Array.from({length: size * size}, (_, i) => (i % size) * 3 + Math.floor(i / size) + 20 * random());
  height[77] = -50;
  const neighbors = new Int32Array(8 * size * size).fill(-1);
  for (let i = 0; i < size * size; i++) {
    let k = 8 * i;
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        if (dx === 0 && dy === 0) continue;
        const x = (i % size) + dx;
        const y = Math.floor(i / size) + dy;
        neighbors[k++] = x < 0 || y < 0 || x >= size || y >= size ? -1 : y * size + x;
      }
    }
  }
  const own = new Uint8Array(size * size).fill(1);
  const routing = routeWater(height, neighbors, own, 0);

  test('every sample falls to its receiver, and all water reaches the outlet, over a hollow too', () => {
    for (let i = 1; i < size * size; i++) {
      expect(routing.filled[i]!).toBeGreaterThan(routing.filled[routing.receiver[i]!]!);
      expect(routing.filled[i]!).toBeGreaterThanOrEqual(height[i]!);
      let at = i;
      for (let steps = 0; at !== 0; steps++) {
        expect(steps).toBeLessThan(size * size);
        at = routing.receiver[at]!;
      }
    }
  });

  test('catchments are split into connected parts below the limit', () => {
    const outlets = splitCatchments(routing, size * size, 25);
    const sizes = new Map<number, number>();
    outlets.forEach((outlet, i) => {
      sizes.set(outlet, (sizes.get(outlet) ?? 0) + 1);
      if (outlet !== i) expect(outlets[routing.receiver[i]!]).toBe(outlet);
    });
    expect([...sizes.values()].reduce((a, b) => a + b, 0)).toBe(size * size);
    for (const count of sizes.values()) expect(count).toBeLessThanOrEqual(25);
    expect(sizes.size).toBeGreaterThan(5);
  });
});
