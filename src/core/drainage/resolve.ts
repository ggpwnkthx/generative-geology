// Which drainage domain and sub-basin a place belongs to.
import {sampleIndex} from './lattice.ts';
import type {Refinements} from './refinement.ts';
import type {SubBasinId} from '../snapshot/ids.ts';
import type {Vec3} from '../partition/geometry.ts';
import {cellAt} from '../partition/quadtree.ts';
import type {Planet} from '../terrain/planet.ts';
import {cellOwner} from '../terrain/surface/evaluate.ts';

/** The domain a direction lies in, or null for open seabed and other ground outside all domains. */
export function domainAt(planet: Planet, direction: Vec3): number | null {
  const {face, x, y} = cellAt(direction, planet.domainSampleLevel);
  const domain = cellOwner(planet, face, x, y);
  return domain === 0 ? null : domain;
}

/** The sub-basin a direction lies in, or null outside all domains. Needs its domain's refinement. */
export function subBasinAt(planet: Planet, refinements: Refinements, direction: Vec3): SubBasinId | null {
  const domain = domainAt(planet, direction);
  if (domain === null) return null;
  const {fields, subBasin} = refinements.domain(domain);
  const {face, x, y} = cellAt(direction, planet.domainSampleLevel);
  const sample = sampleIndex(fields[0]!.samples, face, x, y);
  const number = sample < 0 ? -1 : subBasin[sample]!;
  return number < 0 ? null : {domain, subBasin: number};
}
