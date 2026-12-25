// What deposits make of the rock at a place.
//
// The volume and the surface both ask here, so an outcrop or an entrance on the surface is the one
// that digging meets below it. Deposits apply in order of age: a cave cuts an older vein, and a vein
// does not fill a cave that was open before it.
import {densityCode, isSolidCode} from '../terrain/density.ts';
import {fluidAt, solidAt} from './fill.ts';
import {openDistance, type PlacedDeposit} from './place.ts';

/** A place in the rock, with every deposit applied. One object serves many places. */
export type DepositedRock = {
  /** The code of the material, 0 in an open cavity. */
  material: number;
  /** The least density code any cavity leaves here. */
  density: number;
  /** The cavity that holds the place open, or null. */
  cavity: PlacedDeposit | null;
  /** The code of the natural fluid in that cavity. */
  fluid: number;
  /** The code of the fluid a pore deposit holds here, or -1 where there is no such deposit. */
  pore: number;
};

export function depositedRock(): DepositedRock {
  return {material: 0, density: 0, cavity: null, fluid: 0, pore: -1};
}

/**
 * Applies deposits to rock of a material at a position at the planet's radius and an elevation.
 * `near` must hold, in order of age, every deposit that comes within a density band of the place.
 */
export function applyDeposits(
  near: readonly PlacedDeposit[],
  rock: number,
  x: number,
  y: number,
  z: number,
  elevationMeters: number,
  voxelMeters: number,
  into: DepositedRock,
): void {
  into.material = rock;
  into.density = densityCode(Infinity, voxelMeters);
  into.cavity = null;
  into.fluid = 0;
  into.pore = -1;
  for (const placed of near) {
    const found = placed.at(x, y, z, elevationMeters);
    if (found === null) continue;
    const {storage} = placed.deposit;
    if (storage === 'cavity') {
      const density = densityCode(openDistance(placed, found, elevationMeters), voxelMeters);
      if (density < into.density) into.density = density;
      if (!isSolidCode(density) && into.cavity === null) {
        into.cavity = placed;
        into.material = 0;
        into.fluid = fluidAt(found.fill, elevationMeters);
      }
    }
    if (found.distanceMeters >= 0 || into.cavity !== null) continue;
    const hardened = solidAt(found.fill, elevationMeters);
    if (hardened !== 0) into.material = hardened;
    else if (storage === 'pore') into.pore = fluidAt(found.fill, elevationMeters);
  }
}
