// How deep a voxel lies under the authoritative surface.
//
// Only voxels within a density band of the ground need its exact height; further away a density is
// 0 or 1 whatever the last metres are. The height function is far too costly to call for each of the
// 32,768 voxels of a brick, so it is evaluated at the corners of a 2 m lattice, and a value between
// those corners decides which voxels are near enough to need their own. That value never reaches a
// result: it only says "clearly above" or "clearly below".
import type {Vec3} from '../../partition/geometry.ts';
import {piecesNear} from '../../drainage/river.ts';
import {waterTable} from '../../drainage/water-table.ts';
import {DENSITY_BAND_VOXELS} from '../density.ts';
import {authoritativeTiers} from '../tiers.ts';
import type {SurfaceContext} from '../surface/context.ts';
import {groundFunction, type Ground} from '../surface/evaluate.ts';

/** Voxels between the corners of the lattice. */
const STEP_VOXELS = 4;

/**
 * The most a value between corners may be wrong by, in metres.
 *
 * Two metres apart, corners miss at most the finest noise octaves: 2.2 m, 4.4 m and 8.8 m waves with
 * amplitudes of 0.05, 0.11 and 0.21 m, and curvature of the longer ones worth a few centimetres.
 * tests/terrain/volume.test.ts measures the error and compares whole bricks with exact ones.
 */
export const ESTIMATE_ERROR_METERS = 1;

/** The ground at a place, or which side of it the place clearly is on. */
export type Probe = Ground | 'above' | 'below';

export type GroundProbe = {
  /** `position` coordinates, the same scaled to the planet's radius, and the elevation. */
  readonly at: (px: number, py: number, pz: number, x: number, y: number, z: number, elevation: number) => Probe;
};

/** The authoritative height at any place within `within` metres of a centre at the planet's radius. */
export function authoritativeGround(
  context: SurfaceContext,
  centre: Vec3,
  within: number,
): (x: number, y: number, z: number) => Ground {
  const {planet, refinements} = context;
  return groundFunction(planet, authoritativeTiers(planet.parameters), refinements, centre, within);
}

/** Probes voxels within `within` metres of a centre. `centre` is at the planet's radius. */
export function latticeGround(context: SurfaceContext, centre: Vec3, within: number): GroundProbe {
  const {planet} = context;
  const {radius, parameters} = planet;
  const step = STEP_VOXELS * parameters.voxelMeters;
  const margin = DENSITY_BAND_VOXELS * parameters.voxelMeters + ESTIMATE_ERROR_METERS;
  const ground = authoritativeGround(context, centre, within + 2 * step);

  // Open water stands above the ground of a river's channel and must be known there.
  let highestWater = -Infinity;
  for (const {from, to} of piecesNear(planet.rivers, centre, within, 0)) {
    for (const {bedMeters, depthMeters} of [from, to]) {
      if (bedMeters + depthMeters > highestWater) highestWater = bedMeters + depthMeters;
    }
  }

  // Counted from the centre a corner's three indices take 17 bits each, which reaches 131 km.
  const [i0, j0, k0] = [centre.x, centre.y, centre.z].map(value => Math.floor(value / step) - 65536) as [number, number, number];
  const corners = new Map<number, number>();
  const corner = (i: number, j: number, k: number): number => {
    const key = ((i - i0) * 131072 + (j - j0)) * 131072 + (k - k0);
    let height = corners.get(key);
    if (height === undefined) {
      const x = i * step;
      const y = j * step;
      const z = k * step;
      const scale = radius / Math.sqrt(x * x + y * y + z * z);
      height = ground(x * scale, y * scale, z * scale).height;
      corners.set(key, height);
    }
    return height;
  };
  // Voxels are visited row by row, so the last cell is nearly always the next one too.
  let [atI, atJ, atK] = [NaN, NaN, NaN];
  const cell = new Float64Array(8);
  return {
    at: (px, py, pz, x, y, z, elevation) => {
      const i = Math.floor(px / step);
      const j = Math.floor(py / step);
      const k = Math.floor(pz / step);
      if (i !== atI || j !== atJ || k !== atK) {
        [atI, atJ, atK] = [i, j, k];
        for (let c = 0; c < 8; c++) cell[c] = corner(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2));
      }
      const u = px / step - i;
      const v = py / step - j;
      const w = pz / step - k;
      const low = (cell[0]! * (1 - u) + cell[1]! * u) * (1 - v) + (cell[2]! * (1 - u) + cell[3]! * u) * v;
      const high = (cell[4]! * (1 - u) + cell[5]! * u) * (1 - v) + (cell[6]! * (1 - u) + cell[7]! * u) * v;
      const depth = low * (1 - w) + high * w - elevation;
      if (depth > margin) return 'below';
      if (depth < -margin && elevation > highestWater) return 'above';
      return ground(x, y, z);
    },
  };
}

/** Probes a few scattered places, each exactly. */
export function exactGround(context: SurfaceContext, centre: Vec3, within: number): GroundProbe {
  const ground = authoritativeGround(context, centre, within);
  return {at: (_px, _py, _pz, x, y, z) => ground(x, y, z)};
}

/** The level of open water where the ground is under it. */
export function openWaterLevel(context: SurfaceContext, probe: Probe): number {
  return waterTable(context.planet, typeof probe === 'string' ? null : probe.river);
}
