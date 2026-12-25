// Digs: which are allowed, what they carve, and which bricks they change.
import type {BrickId} from '../../encoding/products.ts';
import type {ProfileParameters} from '../../parameters.ts';
import {brickMeters} from '../../partition/bricks.ts';
import {BRICK_LEVEL, isBrickId} from '../../partition/ids.ts';
import {DENSITY_BAND_VOXELS, DENSITY_STEPS, densityCode} from '../density.ts';
import type {DigOperation} from './state.ts';

/** Thrown for an operation that can never be applied to this place. */
export class EditRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EditRefusedError';
  }
}

/** The least radius: a dug passage is then as wide as the smallest cave passage, four voxels. */
const LEAST_RADIUS_VOXELS = 2;

/** The density code a dig leaves at a squared distance from its centre. */
export function digDensity(squaredMeters: number, radiusMeters: number, voxelMeters: number): number {
  return densityCode(Math.sqrt(squaredMeters) - radiusMeters, voxelMeters);
}

/** How far from its centre a dig can lower a density. */
export function digReach(radiusMeters: number, voxelMeters: number): number {
  return radiusMeters + DENSITY_BAND_VOXELS * voxelMeters;
}

/** The distance along one axis from a coordinate to the nearest voxel centre of a brick. */
function toNearestVoxel(coordinate: number, brick: number, voxels: number, voxelMeters: number): number {
  const low = brick * voxels;
  let voxel = Math.floor(coordinate / voxelMeters);
  if (voxel < low) voxel = low;
  if (voxel > low + voxels - 1) voxel = low + voxels - 1;
  return (voxel + 0.5) * voxelMeters - coordinate;
}

/**
 * The bricks a dig changes, in ascending ID order: those with a voxel whose density it lowers where
 * the ground is solid rock. Where part of the ground is open already fewer of them really change,
 * never others.
 *
 * It looks at no voxel and at nothing of the planet but its parameters, so it costs next to nothing.
 *
 * @throws {EditRefusedError} for a dig that is not finite, is narrower than the smallest passage,
 * leaves the lattice, or changes more than `maxEditReachBricks` bricks.
 */
export function digBricks({centre, radiusMeters}: DigOperation, parameters: ProfileParameters): BrickId[] {
  const {brickVoxels, voxelMeters, maxEditReachBricks} = parameters;
  for (const value of [centre.x, centre.y, centre.z, radiusMeters]) {
    if (!Number.isFinite(value)) throw new EditRefusedError('a dig needs finite coordinates and a finite radius');
  }
  const least = LEAST_RADIUS_VOXELS * voxelMeters;
  if (radiusMeters < least) throw new EditRefusedError(`a dig has a radius of at least ${least} m, got ${radiusMeters}`);
  const tooFar = `a dig changes at most ${maxEditReachBricks} bricks; split a larger one into several`;
  const meters = brickMeters(parameters);
  const reach = digReach(radiusMeters, voxelMeters);
  // A row of bricks through the middle of the sphere would alone be too many.
  if (2 * reach > (maxEditReachBricks + 1) * meters) throw new EditRefusedError(tooFar);

  const near = (coordinate: number): {brick: number; squared: number}[] => {
    const list: {brick: number; squared: number}[] = [];
    const last = Math.floor((coordinate + reach) / meters);
    for (let brick = Math.floor((coordinate - reach) / meters); brick <= last; brick++) {
      const away = toNearestVoxel(coordinate, brick, brickVoxels, voxelMeters);
      list.push({brick: brick + 0, squared: away * away});
    }
    return list;
  };
  const [alongX, alongY, alongZ] = [near(centre.x), near(centre.y), near(centre.z)];
  const bricks: BrickId[] = [];
  for (const x of alongX) {
    for (const y of alongY) {
      for (const z of alongZ) {
        if (digDensity(x.squared + y.squared + z.squared, radiusMeters, voxelMeters) === DENSITY_STEPS) continue;
        const id: BrickId = {level: BRICK_LEVEL, i: x.brick, j: y.brick, k: z.brick};
        if (!isBrickId(id)) throw new EditRefusedError('a dig must lie inside the brick lattice');
        bricks.push(id);
      }
    }
  }
  if (bricks.length > maxEditReachBricks) throw new EditRefusedError(tooFar);
  return bricks;
}
