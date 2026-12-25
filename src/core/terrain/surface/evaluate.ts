// The height function.
//
// One formula serves the authoritative surface, every render level and the ground the refinement
// jobs start from; they differ only in which tiers and octaves take part:
//
//   ground = global + (land · detail + (1 - land) · river)
//   detail = (1 - open) · (domain + sub-basin + local) + open · open-ground
//
// `open` is 0 inside the drainage domains and 1 outside them, and changes smoothly over the outer
// part of a domain, so its seaward edge shows no step. `land` is 0 in a river's channel and 1
// beyond its valley. Each named term is one stage and is held to its declared limit, so the
// surface is never further from the global model than the limits allow.
//
// The value at a place depends on its 3D position and the tiers, and on nothing else: not on the
// patch it was asked for, nor on the other places in the batch. That is what makes the shared edge
// of two patches of one level agree bit for bit, on one face or across two.
import {sampleIndex, interpolate} from '../../drainage/lattice.ts';
import {fieldForQuads, type DomainRefinement, type SubBasinRefinement} from '../../drainage/refinement.ts';
import {piecesNear, riverInfluence, type RiverInfluence} from '../../drainage/river.ts';
import type {SubBasinId} from '../../snapshot/ids.ts';
import type {Vec3} from '../../partition/geometry.ts';
import {cellAt, cellCenter} from '../../partition/quadtree.ts';
import {gradientNoise, smoothstep} from '../noise.ts';
import {levelSpacing, type Octave, type Planet} from '../planet.ts';
import {clampToStage} from '../stages.ts';
import type {SurfaceTiers} from '../tiers.ts';
import {globalSamplesNear, globalValue} from './global.ts';

/** How far inside the domains open ground reaches, as a margin in global spacings. */
const OPEN_BLEND = 0.5;

/** How much the hills of the open seabed are drawn out along the ridge. */
const GRAIN_STRETCH = 4;

/** Steps of crust age that halve the hills of the open seabed, as sediment buries them. */
const BURIAL_STEPS = 40;

/** How rough the land is by its height: plains near the sea, and mountains. */
export function reliefAt(elevation: number, seaLevel: number): number {
  return 0.3 + 0.7 * smoothstep((elevation - seaLevel) / 900);
}

/** The share of open ground, from the margin of the domains against the land and sea outside. */
export function openShare(planet: Planet, inland: number): number {
  return 1 - smoothstep(inland / (OPEN_BLEND * planet.globalSpacing));
}

/** The narrowest valley that quads of a level can carry. */
export function widestValley(planet: Planet, quadLevel: number): number {
  return 3 * levelSpacing(quadLevel, planet.radius);
}

/** Position of open-ground noise: contracted along the ridge, which draws the hills out along it. */
export function grainShift(planet: Planet, x: number, y: number, z: number): number {
  const {grain} = planet;
  return (1 - 1 / GRAIN_STRETCH) * (x * grain.x + y * grain.y + z * grain.z);
}

function octaveSum(octaves: readonly Octave[], quadLevel: number, x: number, y: number, z: number): number {
  let sum = 0;
  for (const {level, wavelength, amplitude, key} of octaves) {
    if (level > quadLevel) break;
    const scale = 1 / wavelength;
    sum += amplitude * gradientNoise(key, x * scale, y * scale, z * scale);
  }
  return sum;
}

/** What a place's height is made of. Terms of tiers that take no part are 0. */
export type Ground = {
  /** Metres above the planet's radius. */
  readonly height: number;
  readonly river: RiverInfluence | null;
};

/** Where refinement results come from; null for a tier whose erosion is not known or not wanted. */
export type ErosionSource = {
  readonly domain: ((domain: number) => DomainRefinement) | null;
  readonly subBasin: ((id: SubBasinId) => SubBasinRefinement) | null;
};

type CellRefinements = {readonly domain: DomainRefinement | null; readonly subBasin: SubBasinRefinement | null};

/**
 * Prepares the height function for places within `within` metres of a centre, both at the
 * planet's radius. The region only decides what is looked up in advance; it changes no value.
 *
 * Refinements are asked for when a place first needs one, and kept for as long as the returned
 * function is.
 */
export function groundFunction(
  planet: Planet,
  tiers: SurfaceTiers,
  source: ErosionSource,
  centre: Vec3,
  within: number,
): (x: number, y: number, z: number) => Ground {
  const {limits, octaves, divides, domainSampleLevel, subBasinSampleLevel, snapshot} = planet;
  const {quadLevel} = tiers;
  const near = globalSamplesNear(planet, centre.x, centre.y, centre.z, within);
  const valley = widestValley(planet, quadLevel);
  const pieces = tiers.domain ? piecesNear(planet.rivers, centre, within, valley) : [];
  const perDomainCell = 1 << (subBasinSampleLevel - domainSampleLevel);

  const domainResults = new Map<number, DomainRefinement>();
  const subBasinResults = new Map<string, SubBasinRefinement>();
  const cells = new Map<number, CellRefinements>();
  const refinementsOf = (face: number, cellX: number, cellY: number): CellRefinements => {
    const key = (face * 4294967296 + cellX) * 65536 + cellY;
    const known = cells.get(key);
    if (known !== undefined) return known;
    let domain: DomainRefinement | null = null;
    let subBasin: SubBasinRefinement | null = null;
    // The cell's centre decides for the whole cell, as it does in the job.
    const owner = cellOwner(planet, face, cellX, cellY);
    if (owner !== 0 && source.domain !== null) {
      domain = domainResults.get(owner) ?? null;
      if (domain === null) {
        domain = source.domain(owner);
        domainResults.set(owner, domain);
      }
      const sample = sampleIndex(domain.fields[0]!.samples, face, cellX, cellY);
      const number = sample < 0 ? -1 : domain.subBasin[sample]!;
      if (tiers.subBasin && source.subBasin !== null && number >= 0) {
        const name = `${owner}.${number}`;
        subBasin = subBasinResults.get(name) ?? null;
        if (subBasin === null) {
          subBasin = source.subBasin({domain: owner, subBasin: number});
          subBasinResults.set(name, subBasin);
        }
      }
    }
    const found = {domain, subBasin};
    cells.set(key, found);
    return found;
  };

  const erosionAt = (
    refinement: DomainRefinement | SubBasinRefinement,
    face: number,
    fineX: number,
    fineY: number,
    x: number,
    y: number,
    z: number,
  ): number => {
    const {samples, erosion} = fieldForQuads(refinement.fields, quadLevel);
    const shift = subBasinSampleLevel - samples.level;
    return interpolate(samples, erosion, face, fineX >> shift, fineY >> shift, x, y, z);
  };

  return (x, y, z) => {
    const global = globalValue(planet, near, x, y, z);
    const relief = reliefAt(global.elevation, snapshot.seaLevelMeters);
    const open = openShare(planet, divides.at(x, y, z).inland);
    let detail = 0;
    if (open > 0) {
      const shift = grainShift(planet, x, y, z);
      const {grain} = planet;
      const buried = 1 / (1 + global.crustAge / BURIAL_STEPS);
      const hills = octaveSum(octaves.open, quadLevel, x - shift * grain.x, y - shift * grain.y, z - shift * grain.z);
      detail = open * clampToStage(limits, 'open-ground', (0.3 + 0.7 * buried) * hills);
    }
    if (open < 1 && tiers.domain) {
      const cell = cellAt({x, y, z}, subBasinSampleLevel);
      const {domain, subBasin} = refinementsOf(
        cell.face,
        Math.floor(cell.x / perDomainCell),
        Math.floor(cell.y / perDomainCell),
      );
      const eroded = domain === null ? 0 : erosionAt(domain, cell.face, cell.x, cell.y, x, y, z);
      let sum = clampToStage(limits, 'domain', relief * octaveSum(octaves.domain, quadLevel, x, y, z) + eroded);
      if (tiers.subBasin) {
        const carved = subBasin === null ? 0 : erosionAt(subBasin, cell.face, cell.x, cell.y, x, y, z);
        sum += clampToStage(limits, 'sub-basin', relief * octaveSum(octaves.subBasin, quadLevel, x, y, z) + carved);
        sum += clampToStage(limits, 'local', relief * octaveSum(octaves.local, quadLevel, x, y, z));
      }
      detail += (1 - open) * sum;
    }
    const river = pieces.length === 0 ? null : riverInfluence(pieces, x, y, z, valley);
    if (river !== null) {
      const cut = clampToStage(limits, 'river', river.bedMeters - global.elevation);
      detail = river.land * detail + (1 - river.land) * cut;
    }
    return {height: global.elevation + detail, river};
  };
}

/** True where water lies on the ground, which is then sediment whatever the rock below it is. */
export function isCovered(planet: Planet, {height, river}: Ground): boolean {
  return height <= planet.snapshot.seaLevelMeters || (river !== null && river.land === 0);
}

/** The domain that owns a domain sample, or 0: the one its centre lies in. */
export function cellOwner(planet: Planet, face: number, x: number, y: number): number {
  const position = cellPosition(planet, planet.domainSampleLevel, face, x, y);
  return planet.divides.at(position.x, position.y, position.z).domain;
}

/** The centre of a cell at the planet's radius. */
export function cellPosition(planet: Planet, level: number, face: number, x: number, y: number): Vec3 {
  const {radius} = planet;
  const centre = cellCenter({face, level, x, y});
  return {x: centre.x * radius, y: centre.y * radius, z: centre.z * radius};
}
