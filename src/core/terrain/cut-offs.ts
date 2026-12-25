// The rule that derives the tier cut-offs: from which patch level on a tier must be drawn.
//
// A patch's level alone fixes its tiers, so a cut-off has to be right for the nearest place its level
// is drawn at. That place follows from the level too: a patch is replaced by its four children where
// its quads would come out wider than `QUAD_PIXELS`. There a length of one quad covers that many
// pixels, and a tier left out moves the ground by at most the limits its stages declare. So
//
//   visible error of leaving a tier out at a level = QUAD_PIXELS · omitted metres / metres per quad
//
// and the tier starts at the first level where that passes `VISIBLE_ERROR_PIXELS`. The camera, its
// field of view and the screen cancel out. This rule is what the contract freeze fixes; the levels
// follow from each profile's limits, and tests/terrain/tier-cutoffs.test.ts holds the two together.
//
// Three choices the plan leaves open:
//
// - The budget is one pixel. The plan names quads of at most 8 pixels and no error; at a pixel, a
//   missing tier moves no outline to the next one.
// - What is left out counts in full: every stage of the tier and of the finer ones, added up, as if
//   all stood at their limits in one place and were seen from the side. The height function mixes some
//   stages instead of adding them, so this errs towards drawing a tier early, and it stays right
//   however they are combined.
// - A quad is as wide as the side of a square of its mean area, which is what the levels are chosen by.
//
// What a patch leaves out within a tier, because its quads are too coarse for it, is not in here: that
// is detail smaller than its quads, and no cut-off could bring it back.
import type {ProfileParameters} from '../parameters.ts';
import {levelSpacing} from './planet.ts';
import {DETAIL_STAGES, stageLimits, type DetailStage, type StageTier} from './stages.ts';
import {quadLevelsPerPatch} from './tiers.ts';

/** The widest a quad is drawn, in pixels: BUILD_PLAN.md, "Performance contract". */
export const QUAD_PIXELS = 8;

/** The most a tier that is left out may move the ground on screen, in pixels. */
export const VISIBLE_ERROR_PIXELS = 1;

/** The tiers a coarse patch can leave out, coarsest first. */
const TIERS: readonly StageTier[] = ['global', 'domain', 'sub-basin'];

export type TierCutOffs = {readonly domainCutOffLevel: number; readonly subBasinCutOffLevel: number};

/**
 * The most the ground moves when a tier and all finer ones are left out, in metres.
 *
 * @throws {RangeError} when a stage has no limit for the profile.
 */
export function omittedMeters(
  tier: StageTier,
  parameters: ProfileParameters,
  stages: readonly DetailStage[] = DETAIL_STAGES,
): number {
  const limits = stageLimits(parameters.name, stages);
  let sum = 0;
  for (const stage of stages) if (TIERS.indexOf(stage.tier) >= TIERS.indexOf(tier)) sum += limits[stage.name];
  return sum;
}

/** How far a displacement of the ground shows, in pixels, at the nearest place a level is drawn. */
export function visibleErrorPixels(meters: number, level: number, parameters: ProfileParameters): number {
  const quadMeters = levelSpacing(level + quadLevelsPerPatch(parameters), parameters.planetRadiusMeters);
  return (QUAD_PIXELS * meters) / quadMeters;
}

/**
 * Derives the cut-offs of a profile from its declared amplitude limits, its patches and its planet.
 * The cut-offs the parameters already hold are not read.
 *
 * The finest level always has every tier, because it draws the authoritative surface.
 *
 * @throws {RangeError} when a stage has no limit for the profile.
 */
export function deriveTierCutOffs(
  parameters: ProfileParameters,
  stages: readonly DetailStage[] = DETAIL_STAGES,
): TierCutOffs {
  const cutOff = (tier: StageTier): number => {
    const omitted = omittedMeters(tier, parameters, stages);
    let level = 0;
    while (level < parameters.finestPatchLevel && visibleErrorPixels(omitted, level, parameters) <= VISIBLE_ERROR_PIXELS) level++;
    return level;
  };
  return {domainCutOffLevel: cutOff('domain'), subBasinCutOffLevel: cutOff('sub-basin')};
}
