// Digging on top of the natural volume.
import type {Vec3} from '../../partition/geometry.ts';
import {isSolidCode} from '../density.ts';
import {fluidCode} from '../materials.ts';
import type {Planet} from '../planet.ts';
import {digDensity, digReach} from './digs.ts';
import {SPACE_CAVITY, SPACE_DUG, SPACE_ROCK, type VolumePlace} from './natural.ts';
import {NO_EDITS, type DigOperation, type FluidBody, type VolumeEdits} from './state.ts';

/** Applies the edits to a natural place at a position, in the order they were made. */
export type EditedVolume = (px: number, py: number, pz: number, elevationMeters: number, place: VolumePlace) => void;

/** True when a dig can lower a density within `within` metres of a position. */
export function digReaches(dig: DigOperation, at: Vec3, within: number, voxelMeters: number): boolean {
  const {centre, radiusMeters} = dig;
  const dx = centre.x - at.x;
  const dy = centre.y - at.y;
  const dz = centre.z - at.z;
  const reach = digReach(radiusMeters, voxelMeters) + within;
  return dx * dx + dy * dy + dz * dz < reach * reach;
}

/** Prepares the edits for places within `within` metres of a position. */
export function editedVolume(planet: Planet, edits: VolumeEdits = NO_EDITS, at: Vec3, within: number): EditedVolume {
  const {voxelMeters} = planet.parameters;
  const bodyOfDig = new Map<number, FluidBody>();
  const bodyOfCavity = new Map<string, FluidBody>();
  for (const body of edits.bodies) {
    for (const i of body.digs) bodyOfDig.set(i, body);
    for (const id of body.networks) bodyOfCavity.set(id, body);
  }
  const digs = edits.digs.flatMap((dig, i) =>
    digReaches(dig, at, within, voxelMeters) ? [{...dig.centre, radius: dig.radiusMeters, body: bodyOfDig.get(i)}] : [],
  );
  const cavities = planet.deposits.map(({id}) => bodyOfCavity.get(id));

  return (px, py, pz, elevation, place) => {
    let body: FluidBody | undefined;
    for (const {x, y, z, radius, body: holder} of digs) {
      const dx = px - x;
      const dy = py - y;
      const dz = pz - z;
      const density = digDensity(dx * dx + dy * dy + dz * dz, radius, voxelMeters);
      if (density < place.density) place.density = density;
      // Digs that overlap are connected, so whichever comes first names the right body.
      if (body === undefined && !isSolidCode(density)) body = holder;
    }
    if (place.space === SPACE_ROCK) {
      if (isSolidCode(place.density)) return;
      place.space = SPACE_DUG;
      place.material = 0;
      place.fluid = 0;
      place.pore = -1;
    } else if (place.space >= SPACE_CAVITY) {
      body = cavities[place.space - SPACE_CAVITY];
      if (body === undefined) return;
    } else {
      return;
    }
    if (body !== undefined) place.fluid = elevation <= body.levelMeters ? fluidCode(body.fluid) : 0;
  };
}
