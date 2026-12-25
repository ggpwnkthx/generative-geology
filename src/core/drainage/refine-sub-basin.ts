// The sub-basin job: streams and slopes at about 140 m.
//
// It reads its domain's result and nothing else: the samples it covers, the streams that cross it,
// and the water its upstream sub-basins send. Its own erosion fades to nothing towards its border.
// The streams found at domain spacing do not: they are drawn from the domain's result alone, so
// the sub-basins on both sides of a border, and the halo each keeps of the other, agree on them,
// and no stream meets a sill where it passes from one to the next.
import {latticeHash, latticeKey} from '../random/lattice.ts';
import type {SubBasinId} from '../snapshot/ids.ts';
import {FEATURE_KINDS} from '../terrain/features.ts';
import {smoothstep} from '../terrain/noise.ts';
import type {Planet} from '../terrain/planet.ts';
import {groundFunction} from '../terrain/surface/evaluate.ts';
import type {Vec3} from '../partition/geometry.ts';
import {cellAt} from '../partition/quadtree.ts';
import {KERNEL_CELLS, cellKey, latticeSamples, sampleIndex, sampleNeighbors, withHalo} from './lattice.ts';
import {coarseLevels, riverBeds} from './refine-domain.ts';
import type {DomainRefinement, ErosionField, SubBasinRefinement} from './refinement.ts';
import {accumulateFlow, erodeDownstream, routeWater} from './routing.ts';

/** How strongly water cuts at sub-basin spacing, per root of the samples it drains. */
const STRENGTH = 0.02;

/** The most the job's own erosion lowers, and deposition raises, the ground. */
const DEEPEST = 35;
const HIGHEST_FILL = 20;

/**
 * Rings of samples along the border without erosion of their own, and the rings it fades in over.
 *
 * A neighbour's ground reaches 2 spacings past the border, plus 0.83 for the half cell by which a
 * sample speaks for its cell, and a ring can be as narrow as 0.65 spacings: 4.4 rings. Two levels
 * coarser, as at the sub-basin cut-off, that is 17.4.
 */
const BORDER_REACH = 4.4;
const CLEAR_RINGS = 18;
const FADE_RINGS = 24;

/** A stream shows from this many domain samples of water on, and is deepest at the second number. */
const STREAM_START = 12;
const STREAM_FULL = 1500;
const STREAM_DEPTH = 34;

/** From the middle of a stream to the edge of its valley, in domain spacings. */
const STREAM_REACH = 0.3;

/** How far a stream's node may lie from the centre of its cell, in domain spacings. */
const STREAM_OFFSET = 0.2;

/** Streams at domain spacing: a depth below the ground around them, smooth along and across. */
type Streams = {
  /** The node of a domain sample, at the planet's radius. */
  readonly node: (sample: number) => Vec3;
  /** How deep the streams cut at a position inside a domain cell: 0 or less. */
  readonly cut: (face: number, cellX: number, cellY: number, x: number, y: number, z: number) => number;
};

function domainStreams(planet: Planet, domain: DomainRefinement): Streams {
  const {seed, generatorVersion} = planet.descriptor;
  const {samples} = domain.fields[0]!;
  const {position, spacing, face, x: cellsX, y: cellsY} = samples;
  const keys = [0, 1, 2].map(octave =>
    latticeKey({seed, generatorVersion, featureKind: FEATURE_KINDS.streamOffset, octave}),
  );
  const offset = (axis: number, i: number): number =>
    (latticeHash(keys[axis]!, face[i]!, cellsX[i]!, cellsY[i]!) / 2147483648) * STREAM_OFFSET * spacing;
  const node = (i: number): Vec3 => {
    const x = position[3 * i]! + offset(0, i);
    const y = position[3 * i + 1]! + offset(1, i);
    const z = position[3 * i + 2]! + offset(2, i);
    const scale = planet.radius / Math.sqrt(x * x + y * y + z * z);
    return {x: x * scale, y: y * scale, z: z * scale};
  };
  const depthOf = (i: number): number => {
    const flow = domain.flow[i]!;
    if (flow <= STREAM_START) return 0;
    const share = (Math.sqrt(flow) - Math.sqrt(STREAM_START)) / (Math.sqrt(STREAM_FULL) - Math.sqrt(STREAM_START));
    // Below the sea nothing cuts, and near the divide the domain's streams have faded out.
    const dry = smoothstep((domain.bed[i]! - planet.snapshot.seaLevelMeters) / 40);
    return STREAM_DEPTH * smoothstep(share < 1 ? 0.15 + 0.85 * share : 1) * dry * smoothstep(4 * domain.inside[i]!);
  };

  type Link = {readonly a: Vec3; readonly b: Vec3; readonly from: number; readonly to: number};
  const links = new Map<number, Link | null>();
  const linkOf = (i: number): Link | null => {
    let link = links.get(i);
    if (link === undefined) {
      const next = domain.receiver[i]!;
      const from = next < 0 ? 0 : depthOf(i);
      const to = next < 0 ? 0 : depthOf(next);
      link = from > 0 || (to > 0 && domain.flow[i]! > STREAM_START) ? {a: node(i), b: node(next), from, to} : null;
      links.set(i, link);
    }
    return link;
  };
  const reach = STREAM_REACH * spacing;

  return {
    node,
    cut: (atFace, cellX, cellY, x, y, z) => {
      let deepest = 0;
      // A link's nearest point can be one cell away, and the link can start one cell before that.
      for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          const i = sampleIndex(samples, atFace, cellX + dx, cellY + dy);
          if (i < 0 || domain.own[i] === 0) continue;
          const link = linkOf(i);
          if (link === null) continue;
          const {a, b, from, to} = link;
          const lx = b.x - a.x;
          const ly = b.y - a.y;
          const lz = b.z - a.z;
          const px = x - a.x;
          const py = y - a.y;
          const pz = z - a.z;
          let t = (px * lx + py * ly + pz * lz) / (lx * lx + ly * ly + lz * lz);
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = px - lx * t;
          const ey = py - ly * t;
          const ez = pz - lz * t;
          const near = 1 - (ex * ex + ey * ey + ez * ez) / (reach * reach);
          if (near <= 0) continue;
          const depth = near * near * (from + (to - from) * t);
          if (depth > deepest) deepest = depth;
        }
      }
      return deepest === 0 ? 0 : -deepest;
    },
  };
}

/** Rings from each own sample to the nearest one that is not, counted up to `most`. */
function ringsFromBorder(own: Uint8Array, neighbors: Int32Array, most: number): Uint8Array {
  const rings = new Uint8Array(own.length);
  let edge: number[] = [];
  for (let i = 0; i < own.length; i++) {
    if (own[i] === 0) continue;
    for (let k = 8 * i; k < 8 * i + 8; k++) {
      if (neighbors[k]! < 0 || own[neighbors[k]!] === 0) {
        rings[i] = 1;
        edge.push(i);
        break;
      }
    }
  }
  for (let ring = 2; ring <= most; ring++) {
    const next: number[] = [];
    for (const i of edge) {
      for (let k = 8 * i; k < 8 * i + 8; k++) {
        const neighbor = neighbors[k]!;
        if (neighbor < 0 || own[neighbor] === 0 || rings[neighbor]! > 0) continue;
        rings[neighbor] = ring;
        next.push(neighbor);
      }
    }
    edge = next;
  }
  for (let i = 0; i < own.length; i++) if (own[i] === 1 && rings[i] === 0) rings[i] = most;
  return rings;
}

/**
 * Refines a sub-basin from its domain's refinement. A pure function of the planet and the ID, as
 * long as `domain` is what `refineDomain` returns for the ID's domain.
 *
 * @throws {RangeError} when the domain has no such sub-basin.
 */
export function refineSubBasin(planet: Planet, id: SubBasinId, domain: DomainRefinement): SubBasinRefinement {
  const outletSample = domain.outlets[id.subBasin];
  if (domain.domain !== id.domain || outletSample === undefined) {
    throw new RangeError(`drainage domain ${id.domain} has no sub-basin ${id.subBasin}`);
  }
  const {radius, snapshot, parameters, subBasinSampleLevel: level, domainSampleLevel} = planet;
  const coarse = domain.fields[0]!.samples;
  const shift = level - domainSampleLevel;
  const perCell = 1 << shift;
  const side = 1 << level;

  // The job's own samples are all those inside the sub-basin's domain cells.
  const mine: number[] = [];
  let centreX = 0;
  let centreY = 0;
  let centreZ = 0;
  let cells = 0;
  for (let i = 0; i < coarse.count; i++) {
    if (domain.subBasin[i] !== id.subBasin) continue;
    cells++;
    centreX += coarse.position[3 * i]!;
    centreY += coarse.position[3 * i + 1]!;
    centreZ += coarse.position[3 * i + 2]!;
    for (let dx = 0; dx < perCell; dx++) {
      for (let dy = 0; dy < perCell; dy++) {
        mine.push(cellKey(side, coarse.face[i]!, coarse.x[i]! * perCell + dx, coarse.y[i]! * perCell + dy));
      }
    }
  }
  const samples = latticeSamples(level, withHalo(level, mine, KERNEL_CELLS), radius);
  const {count, position, face, x: cellsX, y: cellsY} = samples;
  const inBasin = (atFace: number, x: number, y: number): boolean => {
    const sample = sampleIndex(coarse, atFace, x >> shift, y >> shift);
    return sample >= 0 && domain.subBasin[sample] === id.subBasin;
  };
  const own = new Uint8Array(count);
  for (let i = 0; i < count; i++) own[i] = inBasin(face[i]!, cellsX[i]!, cellsY[i]!) ? 1 : 0;

  const centre: Vec3 = {x: centreX / cells, y: centreY / cells, z: centreZ / cells};
  let within = 0;
  for (let i = 0; i < count; i++) {
    const dx = position[3 * i]! - centre.x;
    const dy = position[3 * i + 1]! - centre.y;
    const dz = position[3 * i + 2]! - centre.z;
    const squared = dx * dx + dy * dy + dz * dz;
    if (squared > within) within = squared;
  }
  const streams = domainStreams(planet, domain);
  const ground = groundFunction(
    planet,
    // No finer octaves than the samples can carry, and the valleys as wide as they are.
    {domain: true, subBasin: true, quadLevel: level},
    {domain: () => domain, subBasin: null},
    centre,
    Math.sqrt(within),
  );
  const erosion = new Float64Array(count);
  const height = new Float64Array(count);
  const river = riverBeds(planet, samples);
  const fixed = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const x = position[3 * i]!;
    const y = position[3 * i + 1]!;
    const z = position[3 * i + 2]!;
    const cut = streams.cut(face[i]!, cellsX[i]! >> shift, cellsY[i]! >> shift, x, y, z);
    erosion[i] = cut;
    if (own[i] === 0) continue;
    height[i] = ground(x, y, z).height + cut;
    if (river[i]! < Infinity) {
      height[i] = river[i]!;
      fixed[i] = 1;
    }
  }

  // Water crosses a border where the link between two domain samples does.
  const crossing = (from: number, to: number, last: boolean): number => {
    const a = streams.node(from);
    const b = streams.node(to);
    let found = -1;
    for (let step = 0; step <= 64; step++) {
      const t = step / 64;
      const cell = cellAt({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t}, level);
      const sample = sampleIndex(samples, cell.face, cell.x, cell.y);
      if (sample < 0 || own[sample] === 0) continue;
      found = sample;
      if (!last) break;
    }
    return found;
  };
  const next = domain.receiver[outletSample]!;
  let outlet = crossing(outletSample, next < 0 ? outletSample : next, true);
  if (outlet < 0) {
    for (let i = 0; i < count; i++) if (own[i] === 1 && (outlet < 0 || height[i]! < height[outlet]!)) outlet = i;
  }
  const supply = Float64Array.from(own);
  for (let i = 0; i < domain.outlets.length; i++) {
    const upstream = domain.outlets[i]!;
    const into = domain.receiver[upstream]!;
    if (into < 0 || domain.subBasin[into] !== id.subBasin || i === id.subBasin) continue;
    const entry = crossing(upstream, into, false);
    if (entry >= 0) supply[entry] = supply[entry]! + domain.flow[upstream]! * perCell * perCell;
  }

  const neighbors = sampleNeighbors(samples);
  const routing = routeWater(height, neighbors, own, outlet);
  const flow = accumulateFlow(routing, supply);
  const bed = erodeDownstream(routing, flow, STRENGTH, fixed, snapshot.seaLevelMeters);
  const rings = ringsFromBorder(own, neighbors, CLEAR_RINGS + FADE_RINGS);
  const residual = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (own[i] === 0 || fixed[i] === 1) continue;
    const change = bed[i]! - height[i]!;
    const held = change < -DEEPEST ? -DEEPEST : change > HIGHEST_FILL ? HIGHEST_FILL : change;
    residual[i] = held * smoothstep((rings[i]! - CLEAR_RINGS) / FADE_RINGS);
    erosion[i] = erosion[i]! + residual[i]!;
  }

  // Coarse fields: the streams at the coarse samples, and the average of the job's own erosion,
  // which is zero in every coarse cell the border passes through.
  const fields: ErosionField[] = [{samples, erosion}];
  for (const to of coarseLevels(planet, level, parameters.subBasinCutOffLevel)) {
    const down = level - to;
    if (BORDER_REACH * (1 << down) > CLEAR_RINGS) throw new RangeError('the sub-basin tier starts too coarse for its border');
    const keys: number[] = [];
    for (let i = 0; i < count; i++) {
      if (own[i] === 1) keys.push(cellKey(1 << to, face[i]!, cellsX[i]! >> down, cellsY[i]! >> down));
    }
    const set = latticeSamples(to, withHalo(to, uniqueKeys(keys), KERNEL_CELLS), radius);
    const values = new Float64Array(set.count);
    const up = to - domainSampleLevel;
    for (let i = 0; i < set.count; i++) {
      const at = 3 * i;
      values[i] = streams.cut(
        set.face[i]!,
        set.x[i]! >> up,
        set.y[i]! >> up,
        set.position[at]!,
        set.position[at + 1]!,
        set.position[at + 2]!,
      );
    }
    for (let i = 0; i < count; i++) {
      if (residual[i] === 0) continue;
      const at = sampleIndex(set, face[i]!, cellsX[i]! >> down, cellsY[i]! >> down);
      values[at] = values[at]! + residual[i]! / (1 << (2 * down));
    }
    fields.push({samples: set, erosion: values});
  }
  return {id, fields, own, bed, receiver: routing.receiver, flow};
}

function uniqueKeys(keys: readonly number[]): number[] {
  const seen = new Set<number>();
  return keys.filter(key => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
