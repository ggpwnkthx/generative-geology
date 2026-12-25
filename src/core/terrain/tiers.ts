// Which detail a patch uses. Its level alone decides, never the camera and never what happens to
// have been generated.
//
//   level < domainCutOffLevel       the global model, and open-ground noise
//   level ≥ domainCutOffLevel       and domain refinement and rivers
//   level ≥ subBasinCutOffLevel     and sub-basin refinement and local detail
//
// The cut-offs are parameters of the profile, derived from its amplitude limits by the rule in
// cut-offs.ts; there is no constant for them here. Within its tiers a patch also leaves out every
// noise octave and erosion sample finer than its own quads can carry. The authoritative surface uses
// everything.
import type {ProfileParameters} from '../parameters.ts';

export type SurfaceTiers = {
  readonly domain: boolean;
  readonly subBasin: boolean;
  /**
   * The quadtree level whose cells are as large as the quads. An octave belongs to the level whose
   * cells are half its wavelength, so exactly those at or below this level can be drawn.
   */
  readonly quadLevel: number;
};

/** log2 of the quads per side. @throws {RangeError} unless that is a power of two. */
export function quadLevelsPerPatch(parameters: ProfileParameters): number {
  let levels = 0;
  while (1 << levels < parameters.patchQuads && levels < 10) levels++;
  if (1 << levels !== parameters.patchQuads) {
    throw new RangeError(`quads per patch side must be a power of two, got ${parameters.patchQuads}`);
  }
  return levels;
}

/** The tiers of the surface that collision, digging and saves use. */
export function authoritativeTiers(parameters: ProfileParameters): SurfaceTiers {
  return {domain: true, subBasin: true, quadLevel: parameters.finestPatchLevel + quadLevelsPerPatch(parameters)};
}

/**
 * The tiers of a render patch.
 *
 * @throws {RangeError} when the level is not one patches are drawn at.
 */
export function tiersOfLevel(level: number, parameters: ProfileParameters): SurfaceTiers {
  if (!Number.isInteger(level) || level < 0 || level > parameters.finestPatchLevel) {
    throw new RangeError(`a render patch has a level in [0, ${parameters.finestPatchLevel}], got ${level}`);
  }
  if (parameters.subBasinCutOffLevel < parameters.domainCutOffLevel) {
    throw new RangeError('the sub-basin tier cannot start at a coarser level than the domain tier');
  }
  return {
    domain: level >= parameters.domainCutOffLevel,
    subBasin: level >= parameters.subBasinCutOffLevel,
    quadLevel: level + quadLevelsPerPatch(parameters),
  };
}
