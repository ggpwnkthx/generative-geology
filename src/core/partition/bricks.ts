// The brick lattice: cubes of space fixed to the planet, independent of the cube faces.
//
// Brick (i, j, k) fills [i, i+1) × [j, j+1) × [k, k+1) brick sizes along the planet-fixed x, y and
// z axes, so the lattice has no seams and a brick's neighbours are its indices plus or minus one.
// The planet's centre is the low corner of brick (0, 0, 0).
//
// The size comes from the planet's parameters (32 voxels of 0.5 m is 16 m), and callers pass those
// in: a descriptor's `parameters` is a `BrickSize`. With a power-of-two size every operation below
// is exact, so a position on a boundary belongs to the brick above it and one a
// single ulp lower belongs to the brick below; there is no tolerance.
import type {BrickId} from '../encoding/products.ts';
import type {ProfileParameters} from '../parameters.ts';
import type {Vec3} from './geometry.ts';
import {BRICK_LEVEL, assertBrickId, isBrickId} from './ids.ts';

/** The two parameters that fix the lattice. */
export type BrickSize = Pick<ProfileParameters, 'brickVoxels' | 'voxelMeters'>;

/** The six steps to the bricks that share a side, in the order `brickNeighbors` uses. */
const SIDE_STEPS: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** The length of a brick's side in metres. @throws {RangeError} unless it is positive. */
export function brickMeters(size: BrickSize): number {
  const meters = size.brickVoxels * size.voxelMeters;
  if (!(meters > 0 && meters < Infinity)) throw new RangeError(`a brick needs a positive size, got ${meters} m`);
  return meters;
}

/** `floor` that never returns -0, which a position of -0 would otherwise turn into an index. */
function floorIndex(value: number): number {
  return Math.floor(value) + 0;
}

/**
 * The brick that contains a planet-fixed position in metres.
 *
 * @throws {RangeError} when the position is not finite or is outside the lattice's range.
 */
export function brickAt(position: Vec3, size: BrickSize): BrickId {
  const meters = brickMeters(size);
  const id: BrickId = {
    level: BRICK_LEVEL,
    i: floorIndex(position.x / meters),
    j: floorIndex(position.y / meters),
    k: floorIndex(position.z / meters),
  };
  if (!isBrickId(id)) {
    throw new RangeError(`position (${position.x}, ${position.y}, ${position.z}) is outside the brick lattice`);
  }
  return id;
}

/**
 * The planet-fixed position, in metres, of a brick's lowest corner, which the brick owns.
 *
 * @throws {RangeError} when the brick does not exist.
 */
export function brickOrigin(id: BrickId, size: BrickSize): Vec3 {
  assertBrickId(id);
  const meters = brickMeters(size);
  return {x: id.i * meters, y: id.j * meters, z: id.k * meters};
}

/** The planet-fixed position, in metres, of a brick's centre. @throws {RangeError} as above. */
export function brickCenter(id: BrickId, size: BrickSize): Vec3 {
  assertBrickId(id);
  const meters = brickMeters(size);
  return {x: (id.i + 0.5) * meters, y: (id.j + 0.5) * meters, z: (id.k + 0.5) * meters};
}

/**
 * The brick a whole number of steps away along each axis.
 *
 * @throws {RangeError} when either brick is outside the lattice. The lattice ends about 2,000 km
 * above the ground, so for a brick near the planet this is a caller's mistake.
 */
export function brickOffset(id: BrickId, di: number, dj: number, dk: number): BrickId {
  assertBrickId(id);
  const next: BrickId = {level: id.level, i: id.i + di, j: id.j + dj, k: id.k + dk};
  assertBrickId(next);
  return next;
}

/** The six bricks that share a side with a brick: +i, -i, +j, -j, +k, -k. */
export function brickNeighbors(id: BrickId): BrickId[] {
  return SIDE_STEPS.map(([di, dj, dk]) => brickOffset(id, di, dj, dk));
}

/**
 * The 26 bricks that share a side, an edge or a corner with a brick: a one-brick halo, in
 * ascending ID order.
 */
export function brickHalo(id: BrickId): BrickId[] {
  const halo: BrickId[] = [];
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (let dk = -1; dk <= 1; dk++) {
        if (di !== 0 || dj !== 0 || dk !== 0) halo.push(brickOffset(id, di, dj, dk));
      }
    }
  }
  return halo;
}
