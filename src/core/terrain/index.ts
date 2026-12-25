// The surface: which detail a patch uses, how far each stage may move it, and its heights.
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
export {FEATURE_KINDS} from './features.ts';
export {NOISE_LIPSCHITZ, gradientNoise} from './noise.ts';
export {MATERIAL_NAMES, faultOffset, materialCode, rockAt, type MaterialName} from './materials.ts';
export {openPlanet, preparePlanet, type Octave, type Planet, type PresentFault} from './planet.ts';
export * from './surface/index.ts';
