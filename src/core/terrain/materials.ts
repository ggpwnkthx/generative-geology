// Material codes, and the rock at a place.
//
// The surface takes its material from the rock at the eroded surface, by the same function the
// volume uses below it, so an outcrop matches what digging reveals.
import type {PresentFault, Planet} from './planet.ts';
import {smoothstep} from './noise.ts';

/** Every material, in the order of its code. A code is never reused; new ones are appended. */
export const MATERIAL_NAMES = [
  /** Code 0: no material at all, as in a cavity. No surface sample carries it. */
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

/**
 * How far faults have raised the rock at a position at the planet's radius, in metres.
 *
 * Rock left of a trace rose by the throw and rock right of it sank by as much, fading with
 * distance to the trace. Right at the trace the offset jumps by twice the throw: that is the fault.
 */
export function faultOffset(faults: readonly PresentFault[], x: number, y: number, z: number): number {
  let offset = 0;
  for (const {trace, throwMeters, reachMeters} of faults) {
    let nearest = Infinity;
    let side = 0;
    for (let i = 1; i < trace.length; i++) {
      const a = trace[i - 1]!;
      const b = trace[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const px = x - a.x;
      const py = y - a.y;
      const pz = z - a.z;
      let t = (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = px - dx * t;
      const ey = py - dy * t;
      const ez = pz - dz * t;
      const squared = ex * ex + ey * ey + ez * ez;
      if (squared < nearest) {
        nearest = squared;
        // The plane through the piece and the planet's centre; positive is left of the trace.
        side = x * (a.y * b.z - a.z * b.y) + y * (a.z * b.x - a.x * b.z) + z * (a.x * b.y - a.y * b.x);
      }
    }
    const left = 1 - smoothstep(Math.sqrt(nearest) / reachMeters);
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
