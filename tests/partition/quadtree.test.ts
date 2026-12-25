// The quadtrees: one owner per direction, levels that agree, and the tie-break at every boundary.
import {describe, expect, test} from 'bun:test';
import {
  MAX_PATCH_LEVEL,
  OWNERSHIP_TOLERANCE,
  cellAncestor,
  cellAt,
  cellCenter,
  cellChildren,
  cellCorners,
  cellParent,
  cellPoint,
  cellSolidAngle,
  cellsPerSide,
  isPatchId,
  patchIdToString,
  projectToFace,
  qscForward,
  qscInverse,
  type PatchId,
  type Vec3,
} from '@planet/core';
import {CUBE_CORNERS, bits, randomDirection, randomSequence, stepUlps} from './helpers.ts';

function randomCell(random: () => number, level: number): PatchId {
  const side = cellsPerSide(level);
  return {
    face: Math.floor(random() * 6),
    level,
    x: Math.floor(random() * side),
    y: Math.floor(random() * side),
  };
}

/** Every combination of moving each component by -4, 0 or +4 ulps. */
function nudged(v: Vec3): Vec3[] {
  const steps = [-4, 0, 4];
  return steps.flatMap(x =>
    steps.flatMap(y => steps.map(z => ({x: stepUlps(v.x, x), y: stepUlps(v.y, y), z: stepUlps(v.z, z)}))),
  );
}

describe('ownership', () => {
  test('a cell owns its centre at every level', () => {
    const random = randomSequence(10);
    for (let level = 0; level <= MAX_PATCH_LEVEL; level++) {
      for (let i = 0; i < 100; i++) {
        const id = randomCell(random, level);
        expect(cellAt(cellCenter(id), level)).toEqual(id);
      }
    }
  });

  test('the owner at each level is the parent of the owner at the next', () => {
    const random = randomSequence(11);
    const directions = [
      ...Array.from({length: 500}, () => randomDirection(random)),
      ...Array.from({length: 200}, () => cellCorners(randomCell(random, 6))[2]),
      ...CUBE_CORNERS.map(corner => corner.signs),
    ];
    for (const direction of directions) {
      let finer = cellAt(direction, MAX_PATCH_LEVEL);
      for (let level = MAX_PATCH_LEVEL - 1; level >= 0; level--) {
        const owner = cellAt(direction, level);
        expect(cellParent(finer)).toEqual(owner);
        finer = owner;
      }
    }
  });

  test('the owner contains the point, to within the ownership tolerance', () => {
    const random = randomSequence(12);
    // One rounding of the projection on top of the tolerance; see qsc.test.ts.
    const slack = OWNERSHIP_TOLERANCE + 4e-15;
    for (let i = 0; i < 20_000; i++) {
      const direction = randomDirection(random);
      const level = i % (MAX_PATCH_LEVEL + 1);
      const id = cellAt(direction, level);
      const {u, v} = projectToFace(direction, id.face);
      const side = cellsPerSide(level);
      expect(isPatchId(id)).toBe(true);
      expect(u).toBeGreaterThanOrEqual((2 * id.x) / side - 1 - slack);
      expect(u).toBeLessThanOrEqual((2 * (id.x + 1)) / side - 1 + slack);
      expect(v).toBeGreaterThanOrEqual((2 * id.y) / side - 1 - slack);
      expect(v).toBeLessThanOrEqual((2 * (id.y + 1)) / side - 1 + slack);
    }
  });

  test('every corner of a level 3 grid has exactly one owner, one of the cells that touch it', () => {
    const level = 3;
    const side = cellsPerSide(level);
    const touching = new Map<string, {point: Vec3; cells: string[]}>();
    for (let face = 0; face < 6; face++) {
      for (let x = 0; x < side; x++) {
        for (let y = 0; y < side; y++) {
          const id = {face, level, x, y};
          for (const point of cellCorners(id)) {
            const entry = touching.get(bits(point)) ?? {point, cells: []};
            entry.cells.push(patchIdToString(id));
            touching.set(bits(point), entry);
          }
        }
      }
    }
    // Euler: a closed surface of F quadrilaterals has F + 2 corners. More would mean that two
    // cells disagree about a shared corner's bits.
    expect(touching.size).toBe(6 * side * side + 2);
    const sizes = [...touching.values()].map(entry => entry.cells.length);
    expect(sizes.filter(size => size === 3).length).toBe(8);
    expect(sizes.filter(size => size === 4).length).toBe(touching.size - 8);
    for (const {point, cells} of touching.values()) {
      expect(cells).toContain(patchIdToString(cellAt(point, level)));
    }
  });

  test('inside a face a cell owns its low sides, and a few ulps do not change that', () => {
    const random = randomSequence(13);
    for (const level of [1, 5, 7, 17, 23, MAX_PATCH_LEVEL]) {
      const side = cellsPerSide(level);
      for (let i = 0; i < 40; i++) {
        const id = {
          face: i % 6,
          level,
          x: 1 + Math.floor(random() * (side - 1)),
          y: 1 + Math.floor(random() * (side - 1)),
        };
        for (const point of nudged(cellPoint(id, 0, 0))) expect(cellAt(point, level)).toEqual(id);
        for (const point of nudged(cellPoint(id, 0, 0.5))) expect(cellAt(point, level)).toEqual(id);
        for (const point of nudged(cellPoint(id, 0.5, 0))) expect(cellAt(point, level)).toEqual(id);
      }
    }
  });

  test('the tolerance is 2^-44 in face coordinates and no wider', () => {
    const at = (offset: number): number => cellAt(qscInverse({face: 0, u: offset, v: 0.3}), 1).x;
    expect(at(0)).toBe(1);
    expect(at(-0.9 * OWNERSHIP_TOLERANCE)).toBe(1);
    expect(at(-1.1 * OWNERSHIP_TOLERANCE)).toBe(0);
    expect(OWNERSHIP_TOLERANCE).toBe(2 ** -44);
  });

  test('the length of the vector does not matter', () => {
    const random = randomSequence(14);
    for (let i = 0; i < 2_000; i++) {
      const id = randomCell(random, 17);
      const point = i % 2 === 0 ? cellPoint(id, 0, 0) : randomDirection(random);
      const radius = 6_371_000 + (random() - 0.5) * 20_000;
      const position = {x: point.x * radius, y: point.y * radius, z: point.z * radius};
      expect(cellAt(position, 17)).toEqual(cellAt(point, 17));
    }
  });
});

describe('the tree', () => {
  test('children tile their parent and name it', () => {
    const random = randomSequence(15);
    for (let i = 0; i < 300; i++) {
      const id = randomCell(random, i % MAX_PATCH_LEVEL);
      const children = cellChildren(id);
      expect(new Set(children.map(patchIdToString)).size).toBe(4);
      for (const child of children) {
        expect(cellParent(child)).toEqual(id);
        expect(cellAt(cellCenter(child), id.level)).toEqual(id);
      }
      // The parent's corners are the outer corners of its children, bit for bit.
      const [lowLow, highLow, lowHigh, highHigh] = children;
      const corners = cellCorners(id).map(bits);
      expect(bits(cellCorners(lowLow)[0])).toBe(corners[0]!);
      expect(bits(cellCorners(highLow)[1])).toBe(corners[1]!);
      expect(bits(cellCorners(highHigh)[2])).toBe(corners[2]!);
      expect(bits(cellCorners(lowHigh)[3])).toBe(corners[3]!);
      expect(bits(cellCorners(lowLow)[2])).toBe(bits(cellCenter(id)));
    }
  });

  test('ancestors compose, and stop at the whole face', () => {
    const id = {face: 4, level: 17, x: 131071, y: 65535};
    expect(cellAncestor(id, 17)).toEqual(id);
    expect(cellAncestor(id, 7)).toEqual({face: 4, level: 7, x: 127, y: 63});
    expect(cellAncestor(cellAncestor(id, 9), 7)).toEqual(cellAncestor(id, 7));
    expect(cellAncestor(id, 0)).toEqual({face: 4, level: 0, x: 0, y: 0});
    expect(cellParent({face: 4, level: 0, x: 0, y: 0})).toBeNull();
  });

  test('corners run counter-clockwise from low x, low y', () => {
    const [a, b, c, d] = cellCorners({face: 2, level: 2, x: 1, y: 2});
    const expected = [
      [-0.5, 0],
      [0, 0],
      [0, 0.5],
      [-0.5, 0.5],
    ];
    [a, b, c, d].forEach((corner, index) => {
      const {u, v} = qscForward(corner);
      expect(Math.abs(u - expected[index]![0]!)).toBeLessThan(1e-15);
      expect(Math.abs(v - expected[index]![1]!)).toBeLessThan(1e-15);
    });
  });

  test('the cells of a level share the sphere equally', () => {
    for (const level of [0, 5, 7, MAX_PATCH_LEVEL]) {
      expect(cellSolidAngle(level) * 6 * 4 ** level).toBeCloseTo(4 * Math.PI, 12);
    }
  });

  test('refuses cells, levels and points that do not exist', () => {
    const cell = {face: 0, level: 2, x: 1, y: 1};
    expect(() => cellAt({x: 1, y: 0, z: 0}, -1)).toThrow(RangeError);
    expect(() => cellAt({x: 1, y: 0, z: 0}, MAX_PATCH_LEVEL + 1)).toThrow(RangeError);
    expect(() => cellAt({x: 1, y: 0, z: 0}, 1.5)).toThrow(RangeError);
    expect(() => cellAt({x: 0, y: 0, z: 0}, 1)).toThrow(RangeError);
    expect(() => cellParent({...cell, x: 4})).toThrow(RangeError);
    expect(() => cellCenter({...cell, face: 6})).toThrow(RangeError);
    expect(() => cellAncestor(cell, 3)).toThrow(RangeError);
    expect(() => cellChildren({face: 0, level: MAX_PATCH_LEVEL, x: 0, y: 0})).toThrow(RangeError);
    expect(() => cellPoint(cell, 1.01, 0)).toThrow(RangeError);
    expect(() => cellPoint(cell, 0, NaN)).toThrow(RangeError);
  });
});
