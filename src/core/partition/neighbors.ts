// The neighbours of a cell in all eight directions, across face edges and at cube corners.
//
// Everything here is integer arithmetic on the cube, so it is exact and needs no tolerance. Think
// of the cube scaled so that a face at level L runs from -N to N with N = 2^L; a cell's centre is
// then at the odd coordinates 2x + 1 - N and 2y + 1 - N. A step past an edge folds onto the next
// face: what was one unit beyond the edge becomes one unit below it on the other side.
//
// Two faces rarely agree on which way x and y run. Because every face frame is right-handed, the
// disagreement is always a rotation by quarter turns and never a mirror image; `turns` gives it.
import type {PatchId} from '../encoding/products.ts';
import type {Vec3} from './geometry.ts';
import {assertPatchId, cellsPerSide} from './ids.ts';
import {FACE_COUNT, FACE_FRAMES} from './qsc.ts';

/**
 * The eight directions, counter-clockwise as seen from outside, in the cell's own face axes: `e`
 * is +x, `n` is +y. They are compass-like names for grid directions, not geographic ones — on the
 * polar faces `n` does not point north.
 */
export const DIRECTIONS = ['e', 'ne', 'n', 'nw', 'w', 'sw', 's', 'se'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** The four directions that cross an edge. */
export type EdgeDirection = 'e' | 'n' | 'w' | 's';

/** A number of counter-clockwise quarter turns. */
export type QuarterTurns = 0 | 1 | 2 | 3;

/** What lies past one edge of a face. */
export type FaceCrossing = {
  readonly face: number;
  /**
   * How the axes change: a step that points along `d` in the old face's axes points along `d`
   * rotated counter-clockwise by this many quarter turns in the new face's axes.
   */
  readonly turns: QuarterTurns;
};

/**
 * One neighbour of a cell.
 *
 * Only three faces meet at a cube corner, so the cell in a face's corner has no neighbour
 * diagonally past it: its two edge neighbours there touch each other directly. That case is
 * `missing` rather than null or a repeated cell, so halo code has to decide what to do with it.
 */
export type Neighbor =
  | {readonly kind: 'cell'; readonly id: PatchId; readonly turns: QuarterTurns}
  | {readonly kind: 'missing'};

/** The step of each direction, in the order of `DIRECTIONS`. */
const STEPS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

const MISSING: Neighbor = {kind: 'missing'};

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** `a·i + b·j + c·k` for three axes. */
function combine(i: Vec3, a: number, j: Vec3, b: number, k: Vec3, c: number): Vec3 {
  return {
    x: i.x * a + j.x * b + k.x * c,
    y: i.y * a + j.y * b + k.y * c,
    z: i.z * a + j.z * b + k.z * c,
  };
}

/** The crossing past the edge of `face` that a unit step along (du, dv) leaves by. */
function crossingOf(face: number, du: number, dv: number): FaceCrossing {
  const {normal, u, v} = FACE_FRAMES[face]!;
  const outward = combine(u, du, v, dv, normal, 0);
  for (let next = 0; next < FACE_COUNT; next++) {
    const frame = FACE_FRAMES[next]!;
    if (dot(frame.normal, outward) !== 1) continue;
    // Walking off the edge, "outward" bends down the next face: it becomes minus the old normal.
    const alongU = -dot(normal, frame.u);
    const alongV = -dot(normal, frame.v);
    // The angle of the step after the fold, less its angle before, in quarter turns.
    const after = alongU === 1 ? 0 : alongV === 1 ? 1 : alongU === -1 ? 2 : 3;
    const before = du === 1 ? 0 : dv === 1 ? 1 : du === -1 ? 2 : 3;
    return {face: next, turns: ((after - before + 4) % 4) as QuarterTurns};
  }
  throw new Error(`the face frames do not form a cube at face ${face}`);
}

/**
 * The orientation table: for each face, what lies past each of its four edges. It is derived from
 * `FACE_FRAMES`, so the two cannot disagree; docs/contracts/partition.md writes it out and
 * tests/partition/neighbors.test.ts holds the written copy to it.
 */
export const FACE_CROSSINGS: readonly Readonly<Record<EdgeDirection, FaceCrossing>>[] = FACE_FRAMES.map(
  (_frame, face) => ({
    e: crossingOf(face, 1, 0),
    n: crossingOf(face, 0, 1),
    w: crossingOf(face, -1, 0),
    s: crossingOf(face, 0, -1),
  }),
);

/** A direction rotated counter-clockwise by quarter turns. */
export function rotateDirection(direction: Direction, turns: QuarterTurns): Direction {
  return DIRECTIONS[(DIRECTIONS.indexOf(direction) + 2 * turns) % 8]!;
}

/**
 * The direction that leads back: if `neighbor` in `direction` is a cell with `turns`, that cell's
 * neighbour in `returnDirection(direction, turns)` is the cell started from.
 */
export function returnDirection(direction: Direction, turns: QuarterTurns): Direction {
  return DIRECTIONS[(DIRECTIONS.indexOf(direction) + 4 + 2 * turns) % 8]!;
}

/**
 * The cell next to a cell in one direction, at the same level.
 *
 * @throws {RangeError} when the cell does not exist.
 */
export function cellNeighbor(id: PatchId, direction: Direction): Neighbor {
  assertPatchId(id);
  const step = STEPS[DIRECTIONS.indexOf(direction)];
  if (step === undefined) throw new RangeError(`unknown direction "${String(direction)}"`);
  const side = cellsPerSide(id.level);
  const x = id.x + step[0];
  const y = id.y + step[1];
  const offX = x < 0 || x >= side;
  const offY = y < 0 || y >= side;
  if (offX && offY) return MISSING;
  if (!offX && !offY) return {kind: 'cell', id: {face: id.face, level: id.level, x, y}, turns: 0};

  const edge: EdgeDirection = offX ? (x < 0 ? 'w' : 'e') : y < 0 ? 's' : 'n';
  const {face, turns} = FACE_CROSSINGS[id.face]![edge];
  // The centre of the cell past the edge, folded onto the cube's surface: on the edge's own axis
  // it is on the next face, at `side`; along the old normal it is one unit below the edge.
  const a = offX ? (x < 0 ? -side : side) : 2 * x + 1 - side;
  const b = offY ? (y < 0 ? -side : side) : 2 * y + 1 - side;
  const from = FACE_FRAMES[id.face]!;
  const to = FACE_FRAMES[face]!;
  const centre = combine(from.u, a, from.v, b, from.normal, side - 1);
  return {
    kind: 'cell',
    id: {
      face,
      level: id.level,
      x: (dot(centre, to.u) + side - 1) / 2,
      y: (dot(centre, to.v) + side - 1) / 2,
    },
    turns,
  };
}

/** All eight neighbours, in the order of `DIRECTIONS`. @throws {RangeError} for no such cell. */
export function cellNeighbors(id: PatchId): Neighbor[] {
  return DIRECTIONS.map(direction => cellNeighbor(id, direction));
}
