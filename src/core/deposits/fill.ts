// What fills a deposit today, from its fill history.
//
// Contents and shape are separate: nothing here knows whether the deposit is a vein, a cave or an
// aquifer, and nothing in shape.ts knows what is in it.
import type {DepositDescriptor, Substance} from '../snapshot/format.ts';
import {fluidCode, materialCode} from '../terrain/materials.ts';

/** A deposit's contents on one piece of crust. Levels are elevations today, in metres. */
export type FillState = {
  /** What has hardened, oldest first: the space at and below each level that was still open then. */
  readonly solids: readonly {readonly material: number; readonly levelMeters: number}[];
  /** The code of the fluid in the space that is left, 0 when it holds air alone. */
  readonly fluid: number;
  /** The fluid stands at and below this; Infinity when it fills the shape. */
  readonly fluidLevelMeters: number;
};

const SOLIDS = {ore: 'ore', calcite: 'calcite', basalt: 'basalt'} as const;
const FLUIDS = {water: 'water', lava: 'lava'} as const;

function isSolid(substance: Substance): substance is keyof typeof SOLIDS {
  return substance in SOLIDS;
}

/**
 * Plays a fill history through in order.
 *
 * A solid stays where it hardened. A fluid replaces the one before it, and air drains the space
 * down to its level. Rock carries its contents along as it rises, which `upliftSince` adds.
 */
export function presentFill(fill: DepositDescriptor['fill'], upliftSince: (step: number) => number): FillState {
  const solids: {material: number; levelMeters: number}[] = [];
  let fluid = 0;
  let level = -Infinity;
  for (const {step, substance, levelMeters} of fill) {
    const rise = upliftSince(step);
    if (isSolid(substance)) {
      solids.push({material: materialCode(SOLIDS[substance]), levelMeters: (levelMeters ?? Infinity) + rise});
    } else if (substance === 'air') {
      const drained = levelMeters === null ? -Infinity : levelMeters + rise;
      // The fluid has risen with the rock since it came; comparing both today is the same thing.
      if (drained < level) level = drained;
      if (level === -Infinity) fluid = 0;
    } else {
      fluid = fluidCode(FLUIDS[substance]);
      level = (levelMeters ?? Infinity) + rise;
    }
  }
  return {solids, fluid, fluidLevelMeters: level};
}

/** The code of the material that has hardened at an elevation, or 0 where the space is still open. */
export function solidAt(state: FillState, elevationMeters: number): number {
  for (const {material, levelMeters} of state.solids) if (elevationMeters <= levelMeters) return material;
  return 0;
}

/** The top of everything that has hardened: the space above it is open. */
export function hardenedLevel(state: FillState): number {
  let top = -Infinity;
  for (const {levelMeters} of state.solids) if (levelMeters > top) top = levelMeters;
  return top;
}

/** The code of the fluid at an elevation in the space no solid fills. */
export function fluidAt(state: FillState, elevationMeters: number): number {
  return elevationMeters <= state.fluidLevelMeters ? state.fluid : 0;
}
