// The global tier: elevation and crust age between the global samples.
//
// A weighted mean of the samples around a place, like the one between refinement samples, but for
// samples at irregular places. Where they thin out the snapshot's background takes over.
import type {Planet} from '../planet.ts';

/** The reach of a global sample, in global spacings. */
const REACH = 2;

/** Weight of samples below which the background starts to show. Between samples it is about 3. */
const FULL_WEIGHT = 1;

export type GlobalValue = {readonly elevation: number; readonly crustAge: number};

/** The samples that can matter within `within` metres of a centre, five numbers each, in order. */
export function globalSamplesNear(planet: Planet, x: number, y: number, z: number, within: number): Float64Array {
  const {samples, globalSpacing} = planet;
  const reach = REACH * globalSpacing + within;
  const near: number[] = [];
  for (let i = 0; i < samples.length; i += 5) {
    const dx = samples[i]! - x;
    const dy = samples[i + 1]! - y;
    const dz = samples[i + 2]! - z;
    if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
    for (let k = 0; k < 5; k++) near.push(samples[i + k]!);
  }
  return Float64Array.from(near);
}

function backgroundWeight(weights: number): number {
  if (weights >= FULL_WEIGHT) return 0;
  const missing = 1 - weights / FULL_WEIGHT;
  return missing * missing;
}

/** The global model at a position at the planet's radius. `near` holds every sample in reach. */
export function globalValue(planet: Planet, near: Float64Array, x: number, y: number, z: number): GlobalValue {
  const reach = REACH * planet.globalSpacing;
  const scale = 1 / (reach * reach);
  let weights = 0;
  let elevation = 0;
  let crustAge = 0;
  for (let i = 0; i < near.length; i += 5) {
    const dx = near[i]! - x;
    const dy = near[i + 1]! - y;
    const dz = near[i + 2]! - z;
    const left = 1 - (dx * dx + dy * dy + dz * dz) * scale;
    if (left <= 0) continue;
    const weight = left * left * left;
    weights += weight;
    elevation += weight * near[i + 3]!;
    crustAge += weight * near[i + 4]!;
  }
  const {background} = planet.snapshot;
  const rest = backgroundWeight(weights);
  const total = weights + rest;
  return {
    elevation: (elevation + rest * background.elevationMeters) / total,
    crustAge: (crustAge + rest * background.crustAgeSteps) / total,
  };
}

/** Bounds of the global elevation within `within` metres of a position. */
export function globalBounds(planet: Planet, x: number, y: number, z: number, within: number): {low: number; high: number} {
  const near = globalSamplesNear(planet, x, y, z, within);
  const reach = REACH * planet.globalSpacing;
  // A mean lies between the least and the greatest of the values it is taken over.
  let low = Infinity;
  let high = -Infinity;
  // The least weight any place in range can have: every sample as far away as it can be.
  let leastWeight = 0;
  for (let i = 0; i < near.length; i += 5) {
    const value = near[i + 3]!;
    if (value < low) low = value;
    if (value > high) high = value;
    const dx = near[i]! - x;
    const dy = near[i + 1]! - y;
    const dz = near[i + 2]! - z;
    const farthest = (Math.sqrt(dx * dx + dy * dy + dz * dz) + within) / reach;
    if (farthest < 1) {
      const left = 1 - farthest * farthest;
      leastWeight += left * left * left;
    }
  }
  if (leastWeight < FULL_WEIGHT) {
    const {elevationMeters} = planet.snapshot.background;
    return {low: elevationMeters < low ? elevationMeters : low, high: elevationMeters > high ? elevationMeters : high};
  }
  // Near one place the slope says more. The gradient of a weighted mean is the sum of each
  // weight's gradient times its value's distance from the mean, over the total weight, and
  // (1 - q²)³ is nowhere steeper than 1.72 per unit of q.
  const slope = ((near.length / 5) * (1.72 / reach) * (high - low)) / leastWeight;
  const middle = globalValue(planet, near, x, y, z).elevation;
  const spread = slope * within;
  return {
    low: middle - spread > low ? middle - spread : low,
    high: middle + spread < high ? middle + spread : high,
  };
}
