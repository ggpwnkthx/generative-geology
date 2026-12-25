// Material codes, and the rock at a place.
//
// The surface takes its material from the rock at the eroded surface, by the same function the
// volume uses below it, so an outcrop matches what digging reveals.
import type {PresentFault, Planet} from './planet.ts';
import {smoothstep} from './noise.ts';
import {nearestOnTrace} from './trace.ts';

/** Every material, in the order of its code. A code is never reused; new ones are appended. */
export const MATERIAL_NAMES = [
  /** Code 0: no material, as in a cavity. A surface sample carries it where the ground is open. */
  'void',
  'sediment',
  'sandstone',
  'limestone',
  'shale',
  'granite',
  'basalt',
  'ore',
  'calcite',
] as const;
export type MaterialName = (typeof MATERIAL_NAMES)[number];

/** The code of a material, as products carry it. */
export function materialCode(name: MaterialName): number {
  return MATERIAL_NAMES.indexOf(name);
}

/** What can stand in open space or in pores, in the order of its code. Code 0: air. */
export const FLUID_NAMES = ['none', 'water', 'lava'] as const;
export type FluidName = (typeof FLUID_NAMES)[number];

/** The code of a fluid, as products carry it. */
export function fluidCode(name: FluidName): number {
  return FLUID_NAMES.indexOf(name);
}

/**
 * How far faults have raised the rock at a position at the planet's radius, in metres.
 *
 * Rock left of a trace rose by the throw and rock right of it sank by as much, fading with
 * distance to the trace. Right at the trace the offset jumps by twice the throw: that is the fault.
 */
export function faultOffset(faults: readonly PresentFault[], x: number, y: number, z: number): number {
  let offset = 0;
  for (const {trace, throwMeters, reachMeters} of faults) {
    const {squared, side} = nearestOnTrace(trace, x, y, z);
    const left = 1 - smoothstep(Math.sqrt(squared) / reachMeters);
    offset += (side >= 0 ? throwMeters : -throwMeters) * left;
  }
  return offset;
}

/**
 * The code of the rock at a position at the planet's radius and an elevation, before any deposit:
 * the strata, moved by the faults, or the fill of a rift where the crust is younger than they are.
 */
export function rockAt(planet: Planet, x: number, y: number, z: number, elevationMeters: number): number {
  const {snapshot, frames, faults} = planet;
  const crust = frames.crustAt({x, y, z});
  if (snapshot.events.some(event => event.kind === 'rift' && event.fill === crust)) {
    return materialCode(snapshot.riftFill);
  }
  const undone = elevationMeters - faultOffset(faults, x, y, z);
  const layer = snapshot.strata.find(({baseMeters}) => undone >= baseMeters);
  return materialCode((layer ?? snapshot.strata[snapshot.strata.length - 1]!).material);
}
