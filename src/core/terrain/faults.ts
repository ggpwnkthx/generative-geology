// What faults may have done to the rock around a place, for searches.
//
// `faultOffset` in materials.ts says what they did at one place. A search looks at a whole disc of
// ground, where the offset fades and where, across a fault, it jumps.
import {sortNumbers} from '../math/sort.ts';
import type {Vec3} from '../partition/geometry.ts';
import {smoothstep} from './noise.ts';
import type {PresentFault} from './planet.ts';
import {nearestOnTrace} from './trace.ts';

export type OffsetRange = {
  /** `faultOffset` lies between these two at every place of the disc. */
  readonly low: number;
  readonly high: number;
  /** True when a fault may pass through the disc, so that rock in it has moved both ways. */
  readonly parted: boolean;
};

/** Bounds `faultOffset` at every place within `within` metres of one at the planet's radius. */
export function offsetRange(faults: readonly PresentFault[], {x, y, z}: Vec3, within: number): OffsetRange {
  let low = 0;
  let high = 0;
  let parted = false;
  for (const {trace, throwMeters, reachMeters} of faults) {
    const nearest = Math.sqrt(nearestOnTrace(trace, x, y, z).squared);
    const most = throwMeters * (1 - smoothstep((nearest - within) / reachMeters));
    if (!(most > 0)) continue;
    const least = throwMeters * (1 - smoothstep((nearest + within) / reachMeters));
    // The offset jumps across the plane of the piece that is nearest, also beyond the trace's ends.
    // Any piece this near may be the nearest one somewhere in the disc.
    let [left, right] = [false, false];
    for (let i = 1; i < trace.length; i++) {
      const [a, b] = [trace[i - 1]!, trace[i]!];
      const {squared, side} = nearestOnTrace([a, b], x, y, z);
      if (Math.sqrt(squared) > nearest + 2 * within) continue;
      const [nx, ny, nz] = [a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x];
      const aside = side / Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (aside >= -within) left = true;
      if (aside <= within) right = true;
    }
    low += right ? -most : least;
    high += left ? most : -least;
    if (left && right) parted = true;
  }
  return {low, high, parted};
}

/**
 * The places along a straight line at which it may pass from one side of a fault to the other, as
 * shares of the way from `a` to `b`, ascending.
 */
export function planeCrossings(faults: readonly PresentFault[], a: Vec3, b: Vec3): number[] {
  const crossings: number[] = [];
  for (const {trace} of faults) {
    for (let i = 1; i < trace.length; i++) {
      const [p, q] = [trace[i - 1]!, trace[i]!];
      const [nx, ny, nz] = [p.y * q.z - p.z * q.y, p.z * q.x - p.x * q.z, p.x * q.y - p.y * q.x];
      const from = a.x * nx + a.y * ny + a.z * nz;
      const to = b.x * nx + b.y * ny + b.z * nz;
      if ((from < 0 && to > 0) || (from > 0 && to < 0)) crossings.push(from / (from - to));
    }
  }
  return sortNumbers(crossings);
}

/** Which side of each fault a place at the planet's radius is on, as one sign per fault. */
export function faultSides(faults: readonly PresentFault[], {x, y, z}: Vec3): string {
  let sides = '';
  for (const {trace} of faults) sides += nearestOnTrace(trace, x, y, z).side >= 0 ? '+' : '-';
  return sides;
}
