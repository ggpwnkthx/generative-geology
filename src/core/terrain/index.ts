// The surface: which detail a patch uses, how far each stage may move it, and its heights. The volume
// under it: rock, cavities and digging.
export {
  DETAIL_STAGES,
  STAGE_NAMES,
  clampToStage,
  stageLimits,
  type DetailStage,
  type StageLimits,
  type StageName,
  type StageTier,
} from './stages.ts';
export {authoritativeTiers, quadLevelsPerPatch, tiersOfLevel, type SurfaceTiers} from './tiers.ts';
export {
  QUAD_PIXELS,
  VISIBLE_ERROR_PIXELS,
  deriveTierCutOffs,
  omittedMeters,
  visibleErrorPixels,
  type TierCutOffs,
} from './cut-offs.ts';
export {FEATURE_KINDS} from './features.ts';
export {NOISE_LIPSCHITZ, gradientNoise} from './noise.ts';
export {DENSITY_BAND_VOXELS, DENSITY_STEPS} from './density.ts';
export {
  FLUID_NAMES,
  MATERIAL_NAMES,
  faultOffset,
  fluidCode,
  materialCode,
  rockAt,
  type FluidName,
  type MaterialName,
} from './materials.ts';
export {openPlanet, preparePlanet, type Octave, type Planet, type PresentFault} from './planet.ts';
export * from './surface/index.ts';
export * from './volume/index.ts';
