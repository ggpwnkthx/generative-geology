// Whether cavity networks lie where their IDs say.
//
// A network's ID names a drainage domain and a sub-basin (BUILD_PLAN.md, "Stable identifiers"), and
// until sprint 19 makes these IDs in code they are written by hand. A domain follows from the planet
// alone and is checked whenever one is opened. A sub-basin has a number only once its domain is
// refined, which takes a good part of a second, so nothing checks it unless it calls
// `assertNetworkSubBasins`.
import {length3} from '../math/roots.ts';
import {unitVector, type Vec3} from '../partition/geometry.ts';
import type {DepositDescriptor, GeoPoint} from '../snapshot/format.ts';
import {pointDirection} from '../snapshot/frames.ts';
import type {NetworkId} from '../snapshot/ids.ts';
import {SnapshotError} from '../snapshot/schema.ts';
import {levelSpacing, type Planet} from '../terrain/planet.ts';
import type {Refinements} from './refinement.ts';
import {domainAt, subBasinAt} from './resolve.ts';

/** Directions of today along the middle of a deposit, close enough to miss no cell it passes through. */
function middleOf({frames, radius, domainSampleLevel}: Planet, {crust, owner, shape}: DepositDescriptor): Vec3[] {
  const lines: GeoPoint[][] =
    shape.kind === 'sheet'
      ? [[...shape.trace]]
      : [...shape.nodes.map(({point}) => [point]), ...shape.links.map(link => link.map(i => shape.nodes[i]!.point))];
  const spacing = levelSpacing(domainSampleLevel, radius) / 4;
  return lines.flatMap(line => {
    const points = line.map(pointDirection);
    const places = [points[0]!];
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const steps = Math.floor((length3(b.x - a.x, b.y - a.y, b.z - a.z) * radius) / spacing) + 1;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        places.push(unitVector({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t}));
      }
    }
    return places.map(place => frames.toPresent(crust, owner.event.step, place).direction);
  });
}

function networksOf(planet: Planet): {where: string; owner: NetworkId; middle: Vec3[]}[] {
  return planet.snapshot.deposits.flatMap(deposit =>
    deposit.owner.kind === 'network'
      ? [{where: `deposit "${deposit.name}"`, owner: deposit.owner, middle: middleOf(planet, deposit)}]
      : [],
  );
}

/**
 * Checks that every network lies in the domain its ID names. It refines nothing; `openPlanet` calls it.
 *
 * @throws {SnapshotError} for a domain that does not exist, or that any part of the network's middle
 * line is outside of.
 */
export function assertNetworkDomains(planet: Planet): void {
  for (const {where, owner, middle} of networksOf(planet)) {
    if (!planet.graph.domains.some(({id}) => id === owner.domain)) {
      throw new SnapshotError(`${where} names domain ${owner.domain}, which does not exist`);
    }
    for (const place of middle) {
      const domain = domainAt(planet, place);
      if (domain !== owner.domain) {
        throw new SnapshotError(`${where} names domain ${owner.domain} but lies in ${domain === null ? 'none' : `domain ${domain}`}`);
      }
    }
  }
}

/**
 * Checks that every network lies in the sub-basin its ID names. It needs the refinement of each domain
 * that has a network.
 *
 * Opening a planet does not do this. It would cost a refinement, and it would refuse the
 * hand-written slice for most seeds: the seed shapes the ground that sub-basins are divided by, so their
 * numbers differ from seed to seed, and a number written in a file is right for one of them.
 *
 * @throws {SnapshotError} for a sub-basin that does not exist, or that any part of the network's
 * middle line is outside of.
 */
export function assertNetworkSubBasins(planet: Planet, refinements: Refinements): void {
  assertNetworkDomains(planet);
  for (const {where, owner, middle} of networksOf(planet)) {
    const {outlets} = refinements.domain(owner.domain);
    const named = `${where} names sub-basin ${owner.subBasin} of domain ${owner.domain}`;
    if (owner.subBasin >= outlets.length) throw new SnapshotError(`${named}, which does not exist`);
    for (const place of middle) {
      const subBasin = subBasinAt(planet, refinements, place)?.subBasin;
      if (subBasin !== owner.subBasin) throw new SnapshotError(`${named} but lies in ${subBasin ?? 'none'}`);
    }
  }
}
