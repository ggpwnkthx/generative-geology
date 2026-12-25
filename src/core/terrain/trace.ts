// Distance to a line on the ground: a fault's trace, a vein's, or a passage's.
import type {Vec3} from '../partition/geometry.ts';

export type NearestOnTrace = {
  /** The piece, from point `piece` to the next, and how far along it the nearest place is, 0 to 1. */
  readonly piece: number;
  readonly along: number;
  readonly squared: number;
  /** Positive left of the trace, seen from above in the direction it runs. */
  readonly side: number;
};

/** The place on a trace nearest to a position. The first of two equally near pieces counts. */
export function nearestOnTrace(trace: readonly Vec3[], x: number, y: number, z: number): NearestOnTrace {
  let piece = 0;
  let along = 0;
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
    const length = dx * dx + dy * dy + dz * dz;
    let t = length > 0 ? (px * dx + py * dy + pz * dz) / length : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - dx * t;
    const ey = py - dy * t;
    const ez = pz - dz * t;
    const squared = ex * ex + ey * ey + ez * ez;
    if (squared < nearest) {
      nearest = squared;
      piece = i - 1;
      along = t;
      // The plane through the piece and the planet's centre.
      side = x * (a.y * b.z - a.z * b.y) + y * (a.z * b.x - a.x * b.z) + z * (a.x * b.y - a.y * b.x);
    }
  }
  return {piece, along, squared: nearest, side};
}
