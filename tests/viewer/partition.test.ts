// What the partition's debug modes draw, held against the partition itself: every line must lie in the cell, on the face or along the brick it is drawn for.
import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {
  DIRECTIONS,
  FACE_COUNT,
  RELEASE_PARAMETERS,
  brickAt,
  brickHalo,
  brickIdToString,
  brickMeters,
  cellAt,
  cellNeighbor,
  cellPoint,
  patchIdToString,
  qscForward,
  type PatchId,
  type Vec3,
} from '@planet/core';
import {
  checkAreas,
  checkBrickIds,
  checkCreases,
  checkNeighbors,
  checkRoundTrip,
  checkSharedPoints,
} from '../../src/viewer/checks/partition.ts';
import {
  FACE_COLORS,
  LINE_LIFT_METERS,
  SHOWN_LEVEL,
  brickPiece,
  cellStrokes,
  cellsAt,
  diagonalStrokes,
  faceStrokes,
  neighborLinks,
  partitionObjects,
} from '../../src/viewer/debug/partition.ts';
import {scanForbiddenOperations} from '../../tools/lint/forbidden-ops/index.ts';
import {RADIUS, angleBetween} from '../partition/helpers.ts';

const ROOT = resolve(import.meta.dir, '../..');
const name = (id: PatchId): string => patchIdToString(id);
const length = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);

describe('faces and diagonals', () => {
  test('each face is outlined and numbered on its own ground, in its own colour', () => {
    const drawn = new Set<number>();
    for (const {points, color} of faceStrokes()) {
      const face = FACE_COLORS.indexOf(color);
      drawn.add(face);
      for (const point of points) expect(cellAt(point, 0).face).toBe(face);
    }
    expect(drawn.size).toBe(FACE_COUNT);
    // The outline follows the edge: a hundredth of the face inside it, all the way round.
    for (const {points} of faceStrokes().filter(stroke => stroke.points.length > 100)) {
      for (const point of points) {
        const {u, v} = qscForward(point);
        expect(Math.max(Math.abs(u), Math.abs(v))).toBeCloseTo(0.98, 12);
      }
    }
  });

  test('the diagonals are the lines u = v and u = -v, from corner to corner', () => {
    const strokes = diagonalStrokes();
    expect(strokes.length).toBe(2 * FACE_COUNT);
    for (const {points} of strokes) {
      for (const point of points) {
        const {u, v} = qscForward(point);
        expect(Math.abs(u) - Math.abs(v)).toBeCloseTo(0, 14);
      }
      // Opposite corners of a cube face, seen from the cube's centre.
      expect(angleBetween(points[0]!, points.at(-1)!)).toBeCloseTo(2 * Math.atan(Math.SQRT2), 12);
    }
  });
});

describe('IDs', () => {
  test('every cell of the level is drawn once, and its outline and ID stay inside it', () => {
    const cells = cellsAt(SHOWN_LEVEL);
    expect(new Set(cells.map(name)).size).toBe(6 * 4 ** SHOWN_LEVEL);
    for (const id of cells) {
      for (const {points} of cellStrokes(id)) {
        for (const point of points) expect(name(cellAt(point, id.level))).toBe(name(id));
      }
    }
  });

  test('the digits differ from cell to cell', () => {
    // As places in the cell, so that only the text can tell two labels apart.
    const text = (id: PatchId): string =>
      cellStrokes(id)
        .slice(1)
        .flatMap(stroke => stroke.points)
        .map(point => {
          const {u, v} = qscForward(point);
          const side = 2 ** id.level;
          return `${(((u + 1) / 2) * side - id.x).toFixed(6)},${(((v + 1) / 2) * side - id.y).toFixed(6)}`;
        })
        .join(' ');
    expect(new Set(cellsAt(SHOWN_LEVEL).map(text)).size).toBe(96);
  });
});

describe('neighbours', () => {
  test('every relation is drawn once, between the centres of the two cells, and every missing one is marked', () => {
    const links = neighborLinks(SHOWN_LEVEL);
    const pairs = new Set<string>();
    for (const {from, to, stroke} of links) {
      const {points} = stroke;
      expect(name(cellAt(points[0]!, SHOWN_LEVEL))).toBe(name(from));
      if (to === null) continue;
      expect(name(cellAt(points.at(-1)!, SHOWN_LEVEL))).toBe(name(to));
      pairs.add([name(from), name(to)].sort().join(' '));
      // Two cells that touch are never far apart; a wrong table would draw a line across the globe.
      expect(angleBetween(points[0]!, points.at(-1)!)).toBeLessThan(0.7);
    }
    const missing = links.filter(link => link.to === null);
    expect(missing.length).toBe(24);
    expect(pairs.size).toBe(links.length - missing.length);

    const expected = new Set<string>();
    for (const id of cellsAt(SHOWN_LEVEL)) {
      for (const direction of DIRECTIONS) {
        const neighbor = cellNeighbor(id, direction);
        if (neighbor.kind === 'cell') expected.add([name(id), name(neighbor.id)].sort().join(' '));
      }
    }
    expect([...pairs].sort()).toEqual([...expected].sort());
  });

  test('a missing diagonal is marked towards the cube corner', () => {
    for (const {to, stroke} of neighborLinks(SHOWN_LEVEL)) {
      if (to !== null) continue;
      const end = stroke.points.at(-1)!;
      for (const part of [end.x, end.y, end.z]) expect(Math.abs(part)).toBeCloseTo(1 / Math.sqrt(3), 14);
    }
  });
});

describe('the brick lattice', () => {
  const {middle, bricks, strokes} = brickPiece(RELEASE_PARAMETERS);
  const ids = new Set(bricks.map(brickIdToString));

  test('the ground passes through every brick drawn, and through no brick left out', () => {
    expect(ids.size).toBe(bricks.length);
    expect(ids.has(brickIdToString(middle))).toBe(true);
    // Walk the ground within three bricks of the corner: every brick it meets is drawn.
    const corner = cellPoint({face: 0, level: 0, x: 0, y: 0}, 1, 1);
    const met = new Set<string>();
    for (let a = -24; a <= 24; a++) {
      for (let b = -24; b <= 24; b++) {
        const towards = {x: corner.x + (a * 2) / RADIUS, y: corner.y + (b * 2) / RADIUS, z: corner.z - ((a + b) * 2) / RADIUS};
        const scale = RADIUS / length(towards);
        const position = {x: towards.x * scale, y: towards.y * scale, z: towards.z * scale};
        if (length({x: position.x - corner.x * RADIUS, y: position.y - corner.y * RADIUS, z: position.z - corner.z * RADIUS}) > 48) continue;
        met.add(brickIdToString(brickAt(position, RELEASE_PARAMETERS)));
      }
    }
    expect(met.size).toBeGreaterThan(30);
    expect([...met].filter(id => !ids.has(id))).toEqual([]);
  });

  test('it holds bricks of all three faces, in one piece', () => {
    expect(new Set(strokes.slice(0, -3).map(stroke => FACE_COLORS.indexOf(stroke.color)))).toEqual(new Set([0, 1, 4]));
    const reached = new Set([brickIdToString(middle)]);
    const queue = [middle];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const next of brickHalo(id)) {
        const text = brickIdToString(next);
        if (!ids.has(text) || reached.has(text)) continue;
        reached.add(text);
        queue.push(next);
      }
    }
    expect(reached.size).toBe(bricks.length);
  });

  test('its lines are the 12 edges of each brick, 16 m long and along the axes', () => {
    const edges = strokes.slice(0, -3);
    expect(edges.length).toBe(12 * bricks.length);
    for (const {points} of edges) {
      const [a, b] = [points[0]!, points[1]!];
      const steps = [b.x - a.x, b.y - a.y, b.z - a.z].sort((one, other) => one - other);
      expect(steps).toEqual([0, 0, brickMeters(RELEASE_PARAMETERS)]);
    }
  });

  test('the three cube edges start at the corner and run along the ground', () => {
    const lines = strokes.slice(-3);
    for (const {points} of lines) {
      expect(points[0]).toEqual(lines[0]!.points[0]!);
      for (const point of points) expect(Math.abs(length(point) - RADIUS)).toBeLessThan(1e-8);
    }
    // One lies between each two of the faces, where two components are the same.
    const ends = lines.map(({points}) => points.at(-1)!);
    expect(ends.map(({x, y, z}) => [x === y, x === z, y === z])).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ]);
  });
});

test('the lines are placed on the planet itself, above its ground, and the bricks where they are', () => {
  type Buffers = {geometry: {getAttribute(name: string): {array: ArrayLike<number>}}};
  const ends = (placed: {object: unknown; anchor: Vec3}): Vec3[] => {
    const {array} = (placed.object as Buffers).geometry.getAttribute('position');
    return Array.from({length: array.length / 3}, (_unused, at) => ({
      x: placed.anchor.x + array[at * 3]!,
      y: placed.anchor.y + array[at * 3 + 1]!,
      z: placed.anchor.z + array[at * 3 + 2]!,
    }));
  };
  const globe = partitionObjects(['faces', 'ids'], RELEASE_PARAMETERS).flatMap(ends);
  expect(globe.length).toBeGreaterThan(1_000);
  for (const point of globe) expect(Math.abs(length(point) - RADIUS - LINE_LIFT_METERS)).toBeLessThan(2);
  const piece = partitionObjects(['bricks'], RELEASE_PARAMETERS).flatMap(ends);
  const near = piece.filter(point => Math.abs(length(point) - RADIUS) < 200);
  expect(near.length).toBeGreaterThanOrEqual(24 * brickPiece(RELEASE_PARAMETERS).bricks.length);
});

test('the checks the page and the demo share hold here too', () => {
  for (const check of [checkRoundTrip, checkAreas, checkNeighbors, checkSharedPoints, checkCreases, checkBrickIds]) {
    expect(check()).not.toBe('');
  }
});

test('the partition drawing keeps to the numeric policy, and what places the ground reads no clock, environment or core count', () => {
  const findings = (file: string): ReturnType<typeof scanForbiddenOperations> =>
    scanForbiddenOperations(readFileSync(join(ROOT, file), 'utf8'), file);
  expect(findings('src/viewer/debug/partition.ts')).toEqual([]);
  // These draw numbers the core made and hash nothing, so `Math` and iteration order are theirs to use.
  for (const name of ['plan', 'patch-geometry', 'brick-geometry', 'ground', 'colors']) {
    const file = `src/viewer/streaming/${name}.ts`;
    expect(findings(file).filter(({kind}) => kind !== 'math' && kind !== 'order')).toEqual([]);
  }
});
