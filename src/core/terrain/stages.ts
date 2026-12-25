// The detail stages and their amplitude limits.
//
// Every stage that moves the surface declares the most it may move it, in metres up or down, and
// its result passes through `clampToStage`. Two things rest on that. Height bounds count a stage
// that has not run at its limit, so a stage without one would break culling; and the tier cut-off
// levels follow from the limits of the tiers a coarse patch leaves out.
//
// The limits are per profile, because a profile's sample spacing decides how much is left for
// each tier to add. The `release` values equal the `dev` ones until sprint 14 has a global model
// to measure them on.
import type {ProfileName} from '../parameters.ts';

/** Every stage, in the order they are applied. */
export const STAGE_NAMES = ['open-ground', 'domain', 'river', 'sub-basin', 'local'] as const;
export type StageName = (typeof STAGE_NAMES)[number];

/** The spacing a stage's detail belongs to. */
export type StageTier = 'global' | 'domain' | 'sub-basin';

export type DetailStage = {
  readonly name: StageName;
  /** The coarsest tier a patch must use for this stage to appear in it. */
  readonly tier: StageTier;
  /** The most the stage may raise or lower the surface, in metres. */
  readonly limitMeters: Readonly<Record<ProfileName, number>>;
};

export const DETAIL_STAGES: readonly DetailStage[] = [
  // Directional noise outside every domain: the open seabed, and the slice's undrained margins.
  {name: 'open-ground', tier: 'global', limitMeters: {release: 350, dev: 350}},
  // Domain-spacing noise and the valleys the domain job erodes into it.
  {name: 'domain', tier: 'domain', limitMeters: {release: 320, dev: 320}},
  // How far a river's bed may lie from the global surface it cuts into.
  {name: 'river', tier: 'domain', limitMeters: {release: 130, dev: 130}},
  // Sub-basin noise, streams and the slopes the sub-basin job erodes.
  {name: 'sub-basin', tier: 'sub-basin', limitMeters: {release: 90, dev: 90}},
  // Everything finer than the sub-basin samples.
  {name: 'local', tier: 'sub-basin', limitMeters: {release: 8, dev: 8}},
];

/** The limits of one profile, by stage. */
export type StageLimits = Readonly<Record<StageName, number>>;

/**
 * Collects the limits of a profile.
 *
 * @throws {RangeError} when a stage is not declared, is declared twice, or declares no positive
 * limit for the profile. Nothing is generated without a full set.
 */
export function stageLimits(profile: ProfileName, stages: readonly DetailStage[] = DETAIL_STAGES): StageLimits {
  const limits: Partial<Record<StageName, number>> = {};
  for (const name of STAGE_NAMES) {
    const declared = stages.filter(stage => stage.name === name);
    const limit = declared[0]?.limitMeters[profile];
    if (declared.length !== 1 || limit === undefined || !(limit > 0 && limit < Infinity)) {
      throw new RangeError(`detail stage "${name}" must declare one amplitude limit for profile ${profile}`);
    }
    limits[name] = limit;
  }
  return limits as StageLimits;
}

/** What a stage contributes, held to its declared limit. @throws {RangeError} without a limit. */
export function clampToStage(limits: StageLimits, name: StageName, meters: number): number {
  const limit = limits[name];
  if (limit === undefined) throw new RangeError(`detail stage "${name}" declares no amplitude limit`);
  return meters > limit ? limit : meters < -limit ? -limit : meters;
}
