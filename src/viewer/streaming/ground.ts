// Where a brick's wall is the ground itself, which the patch above it draws already.
//
// The heights are read off the received patches. Nothing is generated here.
import {cellAt, cellsPerSide, patchIdToString, projectToFace, type PatchProduct, type Vec3} from '@planet/core';
import {quadIsOpen} from './patch-geometry.ts';
import type {WallTest} from './brick-geometry.ts';

/** A wall nearer to the ground than this, in metres, is taken for the ground: 1.5 voxels. */
const GROUND_BAND_METERS = 0.75;

/** A place on a patch: the quad it is over, and how far into it. */
function quadUnder(patch: PatchProduct, direction: Vec3): {column: number; row: number; s: number; t: number} {
  const {u, v} = projectToFace(direction, patch.id.face);
  const side = cellsPerSide(patch.id.level);
  const along = (face: number, cell: number): number =>
    Math.min(patch.quads, Math.max(0, (((face + 1) / 2) * side - cell) * patch.quads));
  const [x, y] = [along(u, patch.id.x), along(v, patch.id.y)];
  const [column, row] = [Math.min(patch.quads - 1, Math.floor(x)), Math.min(patch.quads - 1, Math.floor(y))];
  return {column, row, s: x - column, t: y - row};
}

/** The height of a patch's ground at a direction, in metres. */
export function heightOn(patch: PatchProduct, direction: Vec3): number {
  const {column, row, s, t} = quadUnder(patch, direction);
  const height = (dx: number, dy: number): number => patch.height![(row + dy) * (patch.quads + 1) + column + dx]!;
  return (height(0, 0) * (1 - s) + height(1, 0) * s) * (1 - t) + (height(0, 1) * (1 - s) + height(1, 1) * s) * t;
}

/** True when the ground is open in the quad under a direction or in one beside it. */
function nearOpening(patch: PatchProduct, direction: Vec3): boolean {
  const {column, row} = quadUnder(patch, direction);
  for (let y = Math.max(0, row - 1); y <= Math.min(patch.quads - 1, row + 1); y++) {
    for (let x = Math.max(0, column - 1); x <= Math.min(patch.quads - 1, column + 1); x++) {
      if (quadIsOpen(patch, x, y)) return true;
    }
  }
  return false;
}

/**
 * Which walls to draw under patches of a level: those below the ground, and the ground itself only
 * where the patch is open. Where no patch is loaded nothing is known, and nothing is drawn.
 */
export function wallsUnder(patchOf: (name: string) => PatchProduct | undefined, level: number, radius: number): WallTest {
  return position => {
    const patch = patchOf(patchIdToString(cellAt(position, level)));
    if (patch === undefined) return false;
    const elevation = Math.sqrt(position.x ** 2 + position.y ** 2 + position.z ** 2) - radius;
    return elevation < heightOn(patch, position) - GROUND_BAND_METERS || nearOpening(patch, position);
  };
}
