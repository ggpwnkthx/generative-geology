// The six face quadtrees: which cell owns a direction, and where a cell lies.
//
// OWNERSHIP. Every direction belongs to exactly one cell at each level, and `cellAt` is the only
// function that decides which. It looks at the 3D direction alone; there is no way to tell it
// which face the caller was working on. Neighbouring code that reaches one boundary point from two
// faces therefore gets one answer, provided the two 3D points agree. They may not agree to the
// last bit, so the computation has a tolerance built in:
//
//   1. Project onto the face with the largest component (ties: the lowest face number).
//   2. Round u and v to the nearest of 2^44 + 1 equally spaced ownership lines per side. Every
//      cell boundary at every level is one of those lines, so a point within half a spacing of a
//      boundary — 2^-44 in u or v, about 0.3 µm on the ground — is treated as exactly on it.
//   3. If that puts the point on a cube edge or corner, the lowest-numbered face that meets there
//      owns it, and u and v are taken again on that face.
//   4. A cell owns its low-x and low-y sides. A face's last column and row also own the face's
//      high side, which only matters where step 3 chose that face.
//
// Step 2 is what "a few ulps either side of a boundary" is about. The projection's error is below
// 1e-15 (qsc.test.ts), some fifty times less than 2^-44, so however a boundary point was computed
// it rounds to its line. The tolerance moves the place where a last bit can change the answer; it
// cannot remove it. That place is now half a spacing below each boundary, where no grid point,
// patch corner or cell centre ever falls, instead of on the boundary, where they all do.
//
// Levels agree by construction: a cell index is a prefix of the same line number at every level,
// so the owner at level L - 1 is always the parent of the owner at level L.
import type {PatchId} from '../encoding/products.ts';
import type {Vec3} from './geometry.ts';
import {MAX_PATCH_LEVEL, assertPatchId, cellsPerSide} from './ids.ts';
import {FACE_CROSSINGS} from './neighbors.ts';
import {FACE_COUNT, projectToFace, qscForward, qscInverse, type FacePoint} from './qsc.ts';

/** Ownership lines per face side: 2^44 intervals. */
const OWNERSHIP_LINES = 17592186044416;

/** How far, in u or v, a point may be from a cell boundary and still count as on it: 2^-44. */
export const OWNERSHIP_TOLERANCE = 1 / OWNERSHIP_LINES;

/** A point's owner before a level is chosen: the face, and the ownership line below the point. */
type Owner = {readonly face: number; readonly column: number; readonly row: number};

/** The nearest ownership line, kept on the face. */
function nearestLine(coordinate: number): number {
  const line = Math.floor(((coordinate + 1) / 2) * OWNERSHIP_LINES + 0.5);
  return line < 0 ? 0 : line > OWNERSHIP_LINES ? OWNERSHIP_LINES : line;
}

function toOwner(point: FacePoint): Owner {
  return {face: point.face, column: nearestLine(point.u), row: nearestLine(point.v)};
}

/** Steps 1 to 3 of the ownership rule. */
function ownerOf(direction: Vec3): Owner {
  const owner = toOwner(qscForward(direction));
  const crossings = FACE_CROSSINGS[owner.face]!;
  let lowest = owner.face;
  if (owner.column === 0 && crossings.w.face < lowest) lowest = crossings.w.face;
  if (owner.column === OWNERSHIP_LINES && crossings.e.face < lowest) lowest = crossings.e.face;
  if (owner.row === 0 && crossings.s.face < lowest) lowest = crossings.s.face;
  if (owner.row === OWNERSHIP_LINES && crossings.n.face < lowest) lowest = crossings.n.face;
  return lowest === owner.face ? owner : toOwner(projectToFace(direction, lowest));
}

/**
 * The cell that owns a direction at a level. The rule is at the top of this file.
 *
 * The length of the vector does not matter, so a position works as well as a unit direction.
 *
 * @throws {RangeError} for a zero or non-finite vector, or a level that does not exist.
 */
export function cellAt(direction: Vec3, level: number): PatchId {
  const side = cellsPerSide(level);
  const {face, column, row} = ownerOf(direction);
  const linesPerCell = OWNERSHIP_LINES / side;
  const x = Math.floor(column / linesPerCell);
  const y = Math.floor(row / linesPerCell);
  return {face, level, x: x < side ? x : side - 1, y: y < side ? y : side - 1};
}

/** The cell one level up, or null for a whole face. @throws {RangeError} for no such cell. */
export function cellParent(id: PatchId): PatchId | null {
  assertPatchId(id);
  return id.level === 0 ? null : cellAncestor(id, id.level - 1);
}

/**
 * The cell at a coarser level that contains a cell; the cell itself at its own level.
 *
 * @throws {RangeError} when the cell does not exist, or the level is finer than the cell's.
 */
export function cellAncestor(id: PatchId, level: number): PatchId {
  assertPatchId(id);
  const side = cellsPerSide(level);
  if (level > id.level) throw new RangeError(`level ${level} is finer than the cell's own level ${id.level}`);
  const ratio = cellsPerSide(id.level) / side;
  return {face: id.face, level, x: Math.floor(id.x / ratio), y: Math.floor(id.y / ratio)};
}

/**
 * The four cells one level down, x first: (low x, low y), (high x, low y), (low x, high y),
 * (high x, high y).
 *
 * @throws {RangeError} when the cell does not exist or is at `MAX_PATCH_LEVEL`.
 */
export function cellChildren(id: PatchId): readonly [PatchId, PatchId, PatchId, PatchId] {
  assertPatchId(id);
  if (id.level === MAX_PATCH_LEVEL) throw new RangeError(`a level ${MAX_PATCH_LEVEL} cell has no children`);
  const child = (dx: number, dy: number): PatchId => ({
    face: id.face,
    level: id.level + 1,
    x: 2 * id.x + dx,
    y: 2 * id.y + dy,
  });
  return [child(0, 0), child(1, 0), child(0, 1), child(1, 1)];
}

/**
 * The unit direction of a point inside a cell, with `s` and `t` running from 0 to 1 along x and y.
 *
 * When `s` and `t` are multiples of a power of two no finer than level 44 overall — any patch grid
 * is — the face coordinates are exact, so two cells that share a grid point return the same bits
 * for it, whatever their levels and faces.
 *
 * @throws {RangeError} when the cell does not exist, or `s` or `t` is outside [0, 1].
 */
export function cellPoint(id: PatchId, s: number, t: number): Vec3 {
  assertPatchId(id);
  if (!(s >= 0 && s <= 1 && t >= 0 && t <= 1)) {
    throw new RangeError(`a point in a cell has s and t in [0, 1], got (${s}, ${t})`);
  }
  const side = cellsPerSide(id.level);
  return qscInverse({
    face: id.face,
    u: (2 * (id.x + s) - side) / side,
    v: (2 * (id.y + t) - side) / side,
  });
}

/** The unit direction of a cell's centre, which the cell always owns. */
export function cellCenter(id: PatchId): Vec3 {
  return cellPoint(id, 0.5, 0.5);
}

/**
 * The unit directions of a cell's corners, counter-clockwise from (low x, low y). They lie on the
 * cell's boundary, so other cells may own them.
 */
export function cellCorners(id: PatchId): readonly [Vec3, Vec3, Vec3, Vec3] {
  return [cellPoint(id, 0, 0), cellPoint(id, 1, 0), cellPoint(id, 1, 1), cellPoint(id, 0, 1)];
}

/** The solid angle of every cell at a level, in steradians: 4π / (6 · 4^level). */
export function cellSolidAngle(level: number): number {
  const side = cellsPerSide(level);
  return (4 * Math.PI) / (FACE_COUNT * side * side);
}
