// The domain job: valleys and divides at domain spacing, and the split into sub-basins.
//
// Everything it reads comes from the global graph: the samples that outline the domain, the river
// bed that passes through, and the water that enters with it. It asks for no other domain. Its
// erosion fades to nothing towards the divide, where the ground is the global model and noise that
// both sides evaluate alike; only the river, which belongs to the graph, crosses it.
import type {Vec3} from '../partition/geometry.ts';
import {cellAt} from '../partition/quadtree.ts';
import {smoothstep} from '../terrain/noise.ts';
import {levelSpacing, type Planet} from '../terrain/planet.ts';
import {cellOwner, groundFunction} from '../terrain/surface/evaluate.ts';
import {quadLevelsPerPatch} from '../terrain/tiers.ts';
import {WARP_STRETCH} from './divides.ts';
import type {DrainageDomain, RiverNodeRef} from './graph.ts';
import {
  KERNEL_CELLS,
  cellKey,
  foldedKey,
  latticeSamples,
  sampleIndex,
  sampleNeighbors,
  withHalo,
  type LatticeSamples,
} from './lattice.ts';
import type {DomainRefinement, ErosionField} from './refinement.ts';
import {accumulateFlow, erodeDownstream, routeWater, splitCatchments} from './routing.ts';

/** How strongly water cuts at domain spacing, per root of the samples it drains. */
const STRENGTH = 0.25;

/** The most erosion may lower, and deposition raise, the ground at domain spacing. */
const DEEPEST = 240;
const HIGHEST_FILL = 60;

/** The ground over which erosion fades in from the divide, as a margin in global spacings. */
const FADE = 0.45;

/**
 * The most samples in a sub-basin, over the profile's average. Splitting a tree into parts below
 * a limit leaves them about two thirds full.
 */
const FULLEST = 1.15;

/** The domain with an ID. @throws {RangeError} when the graph has none. */
export function domainOf(planet: Planet, id: number): DrainageDomain {
  const domain = planet.graph.domains.find(candidate => candidate.id === id);
  if (domain === undefined) throw new RangeError(`there is no drainage domain ${id}`);
  return domain;
}

/** The cells a domain owns, found outward from its global samples. */
function ownCells(planet: Planet, domain: DrainageDomain): number[] {
  const level = planet.domainSampleLevel;
  const side = 1 << level;
  const seen = new Set<number>();
  const found: number[] = [];
  const visit = (key: number): void => {
    if (key < 0 || seen.has(key)) return;
    seen.add(key);
    const column = Math.floor(key / side);
    if (cellOwner(planet, Math.floor(column / side), column % side, key % side) === domain.id) found.push(key);
  };
  planet.snapshot.samples.forEach((sample, i) => {
    if (!domain.samples.some(entry => entry.sample === sample.id)) return;
    const {samples} = planet;
    const cell = cellAt({x: samples[5 * i]!, y: samples[5 * i + 1]!, z: samples[5 * i + 2]!}, level);
    visit(cellKey(side, cell.face, cell.x, cell.y));
  });
  for (let i = 0; i < found.length; i++) {
    const column = Math.floor(found[i]! / side);
    const face = Math.floor(column / side);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) visit(foldedKey(side, face, (column % side) + dx, (found[i]! % side) + dy));
    }
  }
  return found;
}

/** The planet's own bounding sphere: a region that leaves nothing out. */
export const EVERYWHERE: Vec3 = {x: 0, y: 0, z: 0};

/**
 * The samples a river passes through, each with the river's lowest bed inside it, or NaN for the
 * samples without one.
 */
export function riverBeds(planet: Planet, samples: LatticeSamples): Float64Array {
  const beds = new Float64Array(samples.count).fill(NaN);
  for (const {a, b, from, to} of planet.rivers) {
    const length = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y) + (b.z - a.z) * (b.z - a.z));
    const steps = Math.floor((4 * length) / samples.spacing) + 1;
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      const cell = cellAt({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t}, samples.level);
      const sample = sampleIndex(samples, cell.face, cell.x, cell.y);
      if (sample < 0) continue;
      const bed = from.bedMeters + (to.bedMeters - from.bedMeters) * t;
      if (!(beds[sample]! <= bed)) beds[sample] = bed;
    }
  }
  return beds;
}

/** Averages a field onto the cells of a coarser level. */
function coarserField(planet: Planet, field: ErosionField, level: number): ErosionField {
  const {samples, erosion} = field;
  const shift = samples.level - level;
  const side = 1 << level;
  const keyOf = (i: number): number => cellKey(side, samples.face[i]!, samples.x[i]! >> shift, samples.y[i]! >> shift);
  const keys: number[] = [];
  for (let i = 0; i < samples.count; i++) if (i === 0 || keyOf(i) !== keyOf(i - 1)) keys.push(keyOf(i));
  const coarse = latticeSamples(level, withHalo(level, keys, KERNEL_CELLS), planet.radius);
  const values = new Float64Array(coarse.count);
  for (let i = 0; i < samples.count; i++) {
    const at = sampleIndex(coarse, samples.face[i]!, samples.x[i]! >> shift, samples.y[i]! >> shift);
    values[at] = values[at]! + erosion[i]! / (1 << (2 * shift));
  }
  return {samples: coarse, erosion: values};
}

/** The levels below a job's own that coarse patches of its tier need. */
export function coarseLevels(planet: Planet, sampleLevel: number, cutOffLevel: number): number[] {
  const levels: number[] = [];
  for (let level = sampleLevel - 1; level >= cutOffLevel + quadLevelsPerPatch(planet.parameters); level--) levels.push(level);
  return levels;
}

/** Water that enters with a river, as the number of samples it would fall on in this domain. */
function inflowSamples(planet: Planet, domain: DrainageDomain, ref: RiverNodeRef): number {
  const node = planet.graph.rivers.find(river => river.id === ref.river)!.nodes[ref.node]!;
  const spacing = levelSpacing(planet.domainSampleLevel, planet.radius);
  const perSample = (domain.runoffMetersPerYear * spacing * spacing) / (365.25 * 86400);
  return node.dischargeM3s / perSample;
}

/**
 * Refines a drainage domain. A pure function of the planet and the domain's ID.
 *
 * @throws {RangeError} when there is no such domain.
 */
export function refineDomain(planet: Planet, id: number): DomainRefinement {
  const domain = domainOf(planet, id);
  const {parameters, radius, globalSpacing, snapshot, domainSampleLevel: level} = planet;
  const mine = ownCells(planet, domain);
  const samples = latticeSamples(level, withHalo(level, mine, KERNEL_CELLS), radius);
  const {count, position, spacing} = samples;
  const own = new Uint8Array(count);
  const side = 1 << level;
  for (const key of mine) {
    const column = Math.floor(key / side);
    own[sampleIndex(samples, Math.floor(column / side), column % side, key % side)] = 1;
  }

  const ground = groundFunction(
    planet,
    {domain: true, subBasin: false, quadLevel: parameters.finestPatchLevel + quadLevelsPerPatch(parameters)},
    {domain: null, subBasin: null},
    EVERYWHERE,
    2 * radius,
  );
  const height = new Float64Array(count);
  const inside = new Float64Array(count);
  const river = riverBeds(planet, samples);
  const fixed = new Uint8Array(count);
  // Any sample a neighbour's ground can reach across the divide must carry no erosion, or the two
  // sides would differ there. It lies within the kernel's reach plus the half cell by which a
  // cell's centre speaks for its corners; the margin changes twice as fast as the distance.
  // Coarser fields reach further by as many cells of their own.
  const coarser = coarseLevels(planet, level, parameters.domainCutOffLevel);
  const clear = 2 * WARP_STRETCH * (KERNEL_CELLS + 0.5) * spacing * (1 << coarser.length);
  let outlet = -1;
  for (let i = 0; i < count; i++) {
    if (own[i] === 0) continue;
    const x = position[3 * i]!;
    const y = position[3 * i + 1]!;
    const z = position[3 * i + 2]!;
    height[i] = ground(x, y, z).height;
    inside[i] = smoothstep((planet.divides.at(x, y, z).margin - clear) / (FADE * globalSpacing));
    if (river[i]! < Infinity) {
      height[i] = river[i]!;
      fixed[i] = 1;
      // Inland, the river leaves at its lowest bed inside the domain.
      if (domain.kind === 'inland' && (outlet < 0 || height[i]! < height[outlet]!)) outlet = i;
    }
  }
  if (outlet < 0) {
    // On the coast all water ends at the deepest seabed the domain holds.
    for (let i = 0; i < count; i++) if (own[i] === 1 && (outlet < 0 || height[i]! < height[outlet]!)) outlet = i;
  }

  const routing = routeWater(height, sampleNeighbors(samples), own, outlet);
  const supply = Float64Array.from(own);
  for (const inflow of domain.inflows) {
    // The river enters at its highest bed inside the domain.
    let entry = -1;
    for (let i = 0; i < count; i++) if (fixed[i] === 1 && (entry < 0 || height[i]! > height[entry]!)) entry = i;
    if (entry >= 0) supply[entry] = supply[entry]! + inflowSamples(planet, domain, inflow);
  }
  const flow = accumulateFlow(routing, supply);
  const bed = erodeDownstream(routing, flow, STRENGTH, fixed, snapshot.seaLevelMeters);

  const erosion = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (own[i] === 0 || fixed[i] === 1) continue;
    const change = bed[i]! - height[i]!;
    erosion[i] = inside[i]! * (change < -DEEPEST ? -DEEPEST : change > HIGHEST_FILL ? HIGHEST_FILL : change);
  }

  const average = (parameters.subBasinAreaKm2 * 1e6) / (spacing * spacing);
  const outletOf = splitCatchments(routing, count, Math.floor(FULLEST * average));
  // Numbered by the position of their outlet in the order of cells.
  const outlets: number[] = [];
  const numberOf = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) {
    if (outletOf[i] !== i) continue;
    numberOf[i] = outlets.length;
    outlets.push(i);
  }
  const subBasin = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) if (own[i] === 1) subBasin[i] = numberOf[outletOf[i]!]!;

  const finest: ErosionField = {samples, erosion};
  const fields = [finest, ...coarser.map(to => coarserField(planet, finest, to))];
  return {
    domain: id,
    fields,
    own,
    bed,
    receiver: routing.receiver,
    flow,
    inside,
    subBasin,
    outlets: Int32Array.from(outlets),
  };
}
