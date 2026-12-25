// The neighbour rules, held against an adjacency found by geometry alone: two cells are neighbours
// when they share corners, and the corners come from the projection, which knows nothing about the
// neighbour tables.
import {describe, expect, test} from 'bun:test';
import {
  DIRECTIONS,
  FACE_CROSSINGS,
  MAX_PATCH_LEVEL,
  cellAt,
  cellCorners,
  cellNeighbor,
  cellNeighbors,
  cellPoint,
  patchIdToString,
  returnDirection,
  rotateDirection,
  type Direction,
  type PatchId,
  type QuarterTurns,
  type Vec3,
} from '@planet/core';
import {bits, randomSequence} from './helpers.ts';

/** The corners a cell shares with its neighbour, as indices into `cellCorners`. */
const SHARED: Record<Direction, readonly number[]> = {
  e: [1, 2],
  ne: [2],
  n: [2, 3],
  nw: [3],
  w: [3, 0],
  sw: [0],
  s: [0, 1],
  se: [1],
};

function allCells(level: number): PatchId[] {
  const side = 2 ** level;
  const cells: PatchId[] = [];
  for (let face = 0; face < 6; face++) {
    for (let x = 0; x < side; x++) {
      for (let y = 0; y < side; y++) cells.push({face, level, x, y});
    }
  }
  return cells;
}

describe('face crossings', () => {
  test('the table is the one the contract writes out', () => {
    // [face, turns] past e, n, w, s. docs/contracts/partition.md holds the same table.
    const expected: readonly (readonly (readonly [number, number])[])[] = [
      [[1, 0], [4, 0], [3, 0], [5, 0]],
      [[2, 0], [4, 1], [0, 0], [5, 3]],
      [[3, 0], [4, 2], [1, 0], [5, 2]],
      [[0, 0], [4, 3], [2, 0], [5, 1]],
      [[1, 3], [2, 2], [3, 1], [0, 0]],
      [[1, 1], [0, 0], [3, 3], [2, 2]],
    ];
    const actual = FACE_CROSSINGS.map(({e, n, w, s}) => [e, n, w, s].map(({face, turns}) => [face, turns]));
    expect(actual).toEqual(expected.map(row => row.map(entry => [...entry])));
  });
});

describe('neighbours against geometry', () => {
  for (const level of [0, 1, 2, 3, 4]) {
    test(`level ${level}: every neighbour of every cell is the one that shares its corners`, () => {
      const cells = allCells(level);
      const atCorner = new Map<string, string[]>();
      const cornersOf = new Map<string, string[]>();
      for (const id of cells) {
        const name = patchIdToString(id);
        const corners = cellCorners(id).map(bits);
        cornersOf.set(name, corners);
        for (const corner of corners) atCorner.set(corner, [...(atCorner.get(corner) ?? []), name]);
      }

      let missing = 0;
      for (const id of cells) {
        const name = patchIdToString(id);
        const own = cornersOf.get(name)!;
        const found = new Set<string>();
        for (const direction of DIRECTIONS) {
          // The cells, other than this one, whose shared corners are exactly those of the direction.
          const wanted = SHARED[direction].map(index => own[index]!);
          const geometric = (atCorner.get(wanted[0]!) ?? []).filter(
            other =>
              other !== name &&
              cornersOf.get(other)!.filter(corner => own.includes(corner)).length === wanted.length &&
              wanted.every(corner => cornersOf.get(other)!.includes(corner)),
          );
          const neighbor = cellNeighbor(id, direction);
          if (neighbor.kind === 'missing') {
            missing++;
            expect(wanted.length).toBe(1);
            expect(atCorner.get(wanted[0]!)!.length).toBe(3);
            expect(geometric).toEqual([]);
            continue;
          }
          const text = patchIdToString(neighbor.id);
          expect(geometric).toEqual([text]);
          expect(found.has(text)).toBe(false);
          found.add(text);

          // The orientation: this cell's corner `index`, seen as a corner of an unrotated
          // neighbour, sits where the step back leads; `turns` rotates that to the real one.
          const theirs = cornersOf.get(text)!;
          const back = SHARED[returnDirection(direction, neighbor.turns)];
          expect(wanted.map(corner => theirs.indexOf(corner))).toEqual([...back].reverse());
        }
      }
      // Eight corners, three cells at each, one missing diagonal per cell.
      expect(missing).toBe(24);
    });
  }

  test('across all levels, stepping over a side lands where the geometry says', () => {
    // A point just past the middle of a side, taken a tenth of a cell along the great circle.
    const random = randomSequence(20);
    const middles: readonly [Direction, number, number][] = [
      ['e', 1, 0.5],
      ['n', 0.5, 1],
      ['w', 0, 0.5],
      ['s', 0.5, 0],
    ];
    for (let level = 1; level <= 24; level++) {
      const last = 2 ** level - 1;
      for (let face = 0; face < 6; face++) {
        const along = Math.floor(random() * (last + 1));
        for (const [x, y] of [[0, along], [last, along], [along, 0], [along, last], [0, 0], [last, last]] as const) {
          const id = {face, level, x, y};
          for (const [direction, s, t] of middles) {
            const side = cellPoint(id, s, t);
            const inside = cellPoint(id, s + (0.5 - s) * 0.2, t + (0.5 - t) * 0.2);
            const past: Vec3 = {
              x: 2 * side.x - inside.x,
              y: 2 * side.y - inside.y,
              z: 2 * side.z - inside.z,
            };
            const neighbor = cellNeighbor(id, direction);
            expect(neighbor.kind === 'cell' && neighbor.id).toEqual(cellAt(past, level));
          }
        }
      }
    }
  });
});

describe('orientation', () => {
  test('stepping back returns to the start, at the finest level too', () => {
    const random = randomSequence(21);
    for (const level of [0, 1, 2, 9, 17, MAX_PATCH_LEVEL]) {
      const last = 2 ** level - 1;
      const ends = [0, last, Math.floor(random() * last), Math.floor(random() * last)];
      for (let face = 0; face < 6; face++) {
        for (const x of ends) {
          for (const y of ends) {
            const id = {face, level, x, y};
            for (const direction of DIRECTIONS) {
              const neighbor = cellNeighbor(id, direction);
              if (neighbor.kind === 'missing') continue;
              const back = cellNeighbor(neighbor.id, returnDirection(direction, neighbor.turns));
              expect(back.kind === 'cell' && back.id).toEqual(id);
              expect(back.kind === 'cell' && (back.turns + neighbor.turns) % 4).toBe(0);
            }
          }
        }
      }
    }
  });

  test('walking on in the turned direction goes round the planet and comes home', () => {
    for (const start of [
      {face: 0, level: 4, x: 3, y: 9},
      {face: 4, level: 4, x: 0, y: 15},
      {face: 5, level: 4, x: 7, y: 7},
    ]) {
      for (const first of ['e', 'n', 'w', 's'] as const) {
        let id: PatchId = start;
        let heading: Direction = first;
        const seen = new Set<string>();
        for (let step = 0; step < 4 * 16; step++) {
          seen.add(patchIdToString(id));
          const next = cellNeighbor(id, heading);
          if (next.kind === 'missing') throw new Error('a side always has a neighbour');
          id = next.id;
          heading = rotateDirection(heading, next.turns);
        }
        expect(id).toEqual(start);
        expect(heading).toBe(first);
        expect(seen.size).toBe(4 * 16);
      }
    }
  });

  test('rotating a direction turns it counter-clockwise', () => {
    expect(rotateDirection('e', 1)).toBe('n');
    expect(rotateDirection('se', 1)).toBe('ne');
    expect(rotateDirection('n', 3)).toBe('e');
    expect(returnDirection('e', 0)).toBe('w');
    for (const direction of DIRECTIONS) {
      for (const turns of [0, 1, 2, 3] as QuarterTurns[]) {
        expect(returnDirection(direction, turns)).toBe(rotateDirection(rotateDirection(direction, turns), 2));
      }
    }
  });
});

test('all eight come in the order of DIRECTIONS, and a missing one keeps its place', () => {
  const kinds = cellNeighbors({face: 3, level: 2, x: 3, y: 0}).map(neighbor => neighbor.kind);
  expect(kinds.length).toBe(8);
  expect(kinds.indexOf('missing')).toBe(DIRECTIONS.indexOf('se'));
  expect(kinds.filter(kind => kind === 'missing').length).toBe(1);
  expect(() => cellNeighbors({face: 0, level: 1, x: 2, y: 0})).toThrow(RangeError);
  expect(() => cellNeighbor({face: 0, level: 1, x: 0, y: 0}, 'up' as Direction)).toThrow(RangeError);
});
