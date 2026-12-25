// The volume at any place: `sampleVolumeBatch` of the geology API (BUILD_PLAN.md, "Data and API").
import {depositsNear} from '../../deposits/place.ts';
import {length3} from '../../math/roots.ts';
import type {Vec3} from '../../partition/geometry.ts';
import {waterTable} from '../../drainage/water-table.ts';
import {DENSITY_STEPS} from '../density.ts';
import {boundingSphere} from '../surface/sample.ts';
import {editedVolume} from './edited.ts';
import {exactGround} from './ground.ts';
import {SPACE_ROCK, SPACE_SKY, naturalVolume, volumePlace} from './natural.ts';
import type {VolumeContext} from './state.ts';

/** What can be asked of the volume. Bricks carry the first three. */
export const VOLUME_CHANNELS = ['density', 'material', 'fluid', 'cavity', 'saturation'] as const;
export type VolumeChannel = (typeof VOLUME_CHANNELS)[number];

/** One value per point for every requested channel, null for the others. */
export type VolumeSamples = {
  /** From 0, open, to 1; at 1/2 and above the place is solid. See density.ts. */
  readonly density: Float64Array | null;
  /** Codes of `MATERIAL_NAMES`; 0 exactly where the place is not solid. */
  readonly material: Uint8Array | null;
  /** Codes of `FLUID_NAMES`: what stands in open space, the sea and rivers included; 0 in rock. */
  readonly fluid: Uint8Array | null;
  /** 1 in open space under the ground, natural or dug; 0 in rock and in the open air. */
  readonly cavity: Uint8Array | null;
  /** The share of the space there is, open or in pores, that fluid fills: 0 or 1. */
  readonly saturation: Uint8Array | null;
};

/**
 * The volume at planet-fixed positions in metres.
 *
 * It agrees with the authoritative surface exactly: a place is solid if and only if it is not above
 * the ground and in no cavity or dig. A brick's voxels are these values at the voxel centres. The
 * value at a point does not depend on the other points.
 *
 * @throws {RangeError} for a channel that does not exist or a point at the planet's centre.
 */
export function sampleVolumeBatch(
  points: readonly Vec3[],
  channels: readonly VolumeChannel[],
  context: VolumeContext,
): VolumeSamples {
  for (const channel of channels) {
    if (!VOLUME_CHANNELS.includes(channel)) throw new RangeError(`the volume has no channel "${channel}"`);
  }
  const count = points.length;
  const bytes = (channel: VolumeChannel): Uint8Array | null => (channels.includes(channel) ? new Uint8Array(count) : null);
  const samples = {
    density: channels.includes('density') ? new Float64Array(count) : null,
    material: bytes('material'),
    fluid: bytes('fluid'),
    cavity: bytes('cavity'),
    saturation: bytes('saturation'),
  };
  if (count === 0) return samples;

  const {planet, edits} = context;
  const {radius} = planet;
  const distances = points.map(({x, y, z}) => length3(x, y, z));
  let [low, high] = [Infinity, -Infinity];
  const places = points.map(({x, y, z}, i): Vec3 => {
    const distance = distances[i]!;
    if (!(distance > 0 && distance < Infinity)) throw new RangeError('a point needs a finite position away from the centre');
    if (distance - radius < low) low = distance - radius;
    if (distance - radius > high) high = distance - radius;
    const scale = radius / distance;
    return {x: x * scale, y: y * scale, z: z * scale};
  });
  const {centre, within} = boundingSphere(places);
  const probe = exactGround(context, centre, within);
  const near = depositsNear(planet.deposits, centre, within, low, high);
  const natural = naturalVolume(context, probe, near);
  const around = boundingSphere(points);
  const edited = editedVolume(planet, edits, around.centre, around.within);

  const place = volumePlace();
  points.forEach(({x, y, z}, i) => {
    const elevation = distances[i]! - radius;
    natural(x, y, z, distances[i]!, place);
    edited(x, y, z, elevation, place);
    const {density, material, fluid, space, pore} = place;
    if (samples.density !== null) samples.density[i] = density / DENSITY_STEPS;
    if (samples.material !== null) samples.material[i] = material;
    if (samples.fluid !== null) samples.fluid[i] = fluid;
    if (samples.cavity !== null) samples.cavity[i] = space === SPACE_ROCK || space === SPACE_SKY ? 0 : 1;
    if (samples.saturation !== null) {
      let wet = fluid !== 0;
      if (space === SPACE_ROCK) {
        const at = places[i]!;
        const ground = probe.at(x, y, z, at.x, at.y, at.z, elevation);
        wet = pore >= 0 ? pore > 0 : elevation <= waterTable(planet, typeof ground === 'string' ? null : ground.river);
      }
      samples.saturation[i] = wet ? 1 : 0;
    }
  });
  return samples;
}
