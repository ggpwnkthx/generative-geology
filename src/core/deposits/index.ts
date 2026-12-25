// Deposits: one code path for ore, fluids and caves, and the features a region holds.
export {fluidAt, hardenedLevel, presentFill, solidAt, type FillState} from './fill.ts';
export {depositsNear, openDistance, type DepositAt, type PlacedDeposit, type PresentLink} from './place.ts';
export {applyDeposits, depositedRock, type DepositedRock} from './evaluate.ts';
export {
  ALL_AGES,
  brickBounds,
  cellBounds,
  queryFeatures,
  requestFeatures,
  type AgeRange,
  type FeatureBounds,
} from './features.ts';
