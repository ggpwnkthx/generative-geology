// Which domain a place belongs to, and how far it is from the divide.
//
// The global model outlines a domain only through the samples it groups, so a place belongs to the
// domain of its nearest global sample. Measured straight, that would draw divides as straight
// lines; the place is first displaced by smooth 3D noise, which bends them. The rule looks at the
// 3D position alone and takes no job's result, so it gives one answer in any order.
import type {Hash128} from '../random/hash.ts';
import {latticeKey} from '../random/lattice.ts';
import {pointDirection} from '../snapshot/frames.ts';
import type {GlobalSnapshot} from '../snapshot/format.ts';
import {FEATURE_KINDS} from '../terrain/features.ts';
import {gradientNoise} from '../terrain/noise.ts';
import type {DrainageGraph} from './graph.ts';

/** The displacement's two octaves: wavelength and amplitude, in global spacings. */
const WARPS = [
  {wavelength: 1.2, amplitude: 0.1},
  {wavelength: 0.3, amplitude: 0.025},
] as const;

/**
 * How much further apart two places can be after the displacement than before.
 *
 * Measured over the noise it stays below 1.5; tests/drainage/refinement.test.ts holds it to this.
 */
export const WARP_STRETCH = 1.8;

export type Divide = {
  /** The domain, or 0 outside all of them. */
  readonly domain: number;
  /**
   * How much nearer the place is to its own domain's samples than to any other's, in metres: 0 on
   * the divide, and changing by at most 2 · WARP_STRETCH metres per metre.
   */
  readonly margin: number;
  /** The same for all domains together against the land and sea outside them; negative outside. */
  readonly inland: number;
};

export type Divides = {
  /** The divide at a position at the planet's radius. */
  readonly at: (x: number, y: number, z: number) => Divide;
  /** Every domain that can own a place within `radius` of a position, ascending; 0 for none. */
  readonly near: (x: number, y: number, z: number, radius: number) => number[];
};

export function domainDivides(
  snapshot: GlobalSnapshot,
  graph: DrainageGraph,
  radius: number,
  globalSpacing: number,
  seed: Uint8Array,
  generatorVersion: string,
): Divides {
  // Label 0 is "no domain"; the others follow the graph's order.
  const domains = [0, ...graph.domains.map(domain => domain.id)];
  const count = snapshot.samples.length;
  const label = new Int32Array(count);
  const place = new Float64Array(3 * count);
  snapshot.samples.forEach((sample, i) => {
    const direction = pointDirection(sample.point);
    place[3 * i] = direction.x * radius;
    place[3 * i + 1] = direction.y * radius;
    place[3 * i + 2] = direction.z * radius;
    const owner = graph.domains.findIndex(domain => domain.samples.some(entry => entry.sample === sample.id));
    label[i] = owner + 1;
  });
  const keys: Hash128[] = [];
  for (let octave = 0; octave < 3 * WARPS.length; octave++) {
    keys.push(latticeKey({seed, generatorVersion, featureKind: FEATURE_KINDS.divideWarp, octave}));
  }

  /** The distance from the displaced position to the nearest sample of each label. */
  const distances = (x: number, y: number, z: number): Float64Array => {
    let wx = x;
    let wy = y;
    let wz = z;
    WARPS.forEach(({wavelength, amplitude}, i) => {
      const scale = 1 / (wavelength * globalSpacing);
      const size = amplitude * globalSpacing;
      wx += size * gradientNoise(keys[3 * i]!, x * scale, y * scale, z * scale);
      wy += size * gradientNoise(keys[3 * i + 1]!, x * scale, y * scale, z * scale);
      wz += size * gradientNoise(keys[3 * i + 2]!, x * scale, y * scale, z * scale);
    });
    const best = new Float64Array(domains.length).fill(Infinity);
    for (let i = 0; i < count; i++) {
      const dx = place[3 * i]! - wx;
      const dy = place[3 * i + 1]! - wy;
      const dz = place[3 * i + 2]! - wz;
      const squared = dx * dx + dy * dy + dz * dz;
      if (squared < best[label[i]!]!) best[label[i]!] = squared;
    }
    for (let i = 0; i < best.length; i++) best[i] = Math.sqrt(best[i]!);
    return best;
  };

  return {
    at: (x, y, z) => {
      const best = distances(x, y, z);
      // On an exact tie the lowest label wins, which no refinement can notice: both sides agree there.
      let own = 0;
      for (let i = 1; i < best.length; i++) if (best[i]! < best[own]!) own = i;
      let other = Infinity;
      let inside = Infinity;
      for (let i = 0; i < best.length; i++) {
        if (i !== own && best[i]! < other) other = best[i]!;
        if (i > 0 && best[i]! < inside) inside = best[i]!;
      }
      return {domain: domains[own]!, margin: other - best[own]!, inland: best[0]! - inside};
    },
    near: (x, y, z, radius) => {
      const best = distances(x, y, z);
      let least = Infinity;
      for (const distance of best) if (distance < least) least = distance;
      return domains.filter((_domain, i) => best[i]! <= least + 2 * WARP_STRETCH * radius);
    },
  };
}
