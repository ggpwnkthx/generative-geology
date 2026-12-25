// Density: how a surface between rock and open space is written into voxels.
//
// A density runs from 0, open, to 1, solid, and passes 1/2 at the surface between them. It follows
// the signed distance to that surface over two voxels to each side, so a mesh drawn through 1/2
// finds the surface between the voxel centres.
//
// It is a whole number of 128ths, rounded down after every operation. Rounding down keeps the one
// thing that must be exact: a place is at 1/2 or above precisely when its signed distance is not
// negative. The 129 codes fit a byte and every density is an exact double, and since an operation
// only ever takes the lower of two codes, the order of overlapping digs does not matter and a
// checkpoint continues exactly where a replay would.

/** Codes per unit of density. */
export const DENSITY_STEPS = 128;

/** The least code that is solid. */
const SOLID_CODE = DENSITY_STEPS / 2;

/** Voxels to each side of a surface over which density changes. */
export const DENSITY_BAND_VOXELS = 2;

/** The density code at a signed distance in metres, positive in rock. */
export function densityCode(insideRockMeters: number, voxelMeters: number): number {
  const share = 0.5 + insideRockMeters / (2 * DENSITY_BAND_VOXELS * voxelMeters);
  if (share >= 1) return DENSITY_STEPS;
  return share <= 0 ? 0 : Math.floor(share * DENSITY_STEPS);
}

export function isSolidCode(code: number): boolean {
  return code >= SOLID_CODE;
}
