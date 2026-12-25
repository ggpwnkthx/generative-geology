// Height bounds of a cell, before anything in it is generated.
//
// They hold for every place in the cell on the authoritative surface and on every render level
// from the cell's own to the finest. They come from the tiers of the *next coarser* level, plus
// the declared limit of every finer stage. A patch can therefore carry the bounds of its children
// without asking for a refinement it did not need itself, which is how a client learns them before
// it decides to go further down. The level alone fixes what is looked at, so the bounds of a cell
// are the same whatever has been generated.
//
// Everything below is an interval that contains the matching term of evaluate.ts.
import type {PatchId} from '../../encoding/products.ts';
import type {Vec3} from '../../partition/geometry.ts';
import {assertPatchId} from '../../partition/ids.ts';
import {cellPoint} from '../../partition/quadtree.ts';
import {KERNEL_SPACINGS} from '../../drainage/lattice.ts';
import {WARP_STRETCH} from '../../drainage/divides.ts';
import type {ErosionField} from '../../drainage/refinement.ts';
import {piecesNear} from '../../drainage/river.ts';
import {NOISE_LIPSCHITZ, gradientNoise} from '../noise.ts';
import {levelSpacing, type Octave, type Planet} from '../planet.ts';
import {clampToStage, type StageName} from '../stages.ts';
import {tiersOfLevel} from '../tiers.ts';
import type {SurfaceContext} from './context.ts';
import {grainShift, openShare, reliefAt, widestValley} from './evaluate.ts';
import {globalBounds} from './global.ts';

export type HeightBounds = {readonly min: number; readonly max: number};

type Interval = {readonly low: number; readonly high: number};

/** Added to both ends, in metres: far more than the rounding of any sum here. */
const ROUNDING = 1e-3;

/** Points per side of the cell's outline that its bounding sphere is measured on, and what is added. */
const OUTLINE = 8;
const OUTLINE_SLACK = 1.03;

function hull(a: Interval, b: Interval): Interval {
  return {low: a.low < b.low ? a.low : b.low, high: a.high > b.high ? a.high : b.high};
}

function sum(a: Interval, b: Interval): Interval {
  return {low: a.low + b.low, high: a.high + b.high};
}

const ZERO: Interval = {low: 0, high: 0};

/** The centre of a cell at the planet's radius, and how far from it the cell can reach. */
export function cellSphere(planet: Planet, id: PatchId): {centre: Vec3; within: number} {
  const {radius} = planet;
  const middle = cellPoint(id, 0.5, 0.5);
  let widest = 0;
  const visit = (s: number, t: number): void => {
    const point = cellPoint(id, s, t);
    const dx = point.x - middle.x;
    const dy = point.y - middle.y;
    const dz = point.z - middle.z;
    const squared = dx * dx + dy * dy + dz * dz;
    if (squared > widest) widest = squared;
  };
  for (let i = 0; i <= OUTLINE; i++) {
    const t = i / OUTLINE;
    visit(t, 0);
    visit(t, 1);
    visit(0, t);
    visit(1, t);
  }
  return {
    centre: {x: middle.x * radius, y: middle.y * radius, z: middle.z * radius},
    within: Math.sqrt(widest) * radius * OUTLINE_SLACK,
  };
}

/**
 * Noise near a place: each octave is within its slope of the value there. An octave that some
 * level from `always` on may leave out can also be 0.
 */
function noiseInterval(octaves: readonly Octave[], always: number, x: number, y: number, z: number, within: number): Interval {
  let total = ZERO;
  for (const {level, wavelength, amplitude, key} of octaves) {
    const spread = (NOISE_LIPSCHITZ * within) / wavelength;
    let part: Interval = {low: -1, high: 1};
    if (spread < 2) {
      const value = gradientNoise(key, x / wavelength, y / wavelength, z / wavelength);
      part = {low: value - spread < -1 ? -1 : value - spread, high: value + spread > 1 ? 1 : value + spread};
    }
    if (level > always) part = hull(part, ZERO);
    total = sum(total, {low: part.low * amplitude, high: part.high * amplitude});
  }
  return total;
}

/** An interval times a factor between `least` and `most`, both positive. */
function scaled(interval: Interval, least: number, most: number): Interval {
  return {
    low: interval.low < 0 ? interval.low * most : interval.low * least,
    high: interval.high > 0 ? interval.high * most : interval.high * least,
  };
}

/** The values of a refinement's fields that a place within `within` of a centre can be made of. */
function erosionInterval(fields: readonly ErosionField[], quadLevel: number, centre: Vec3, within: number): Interval | null {
  let found: Interval | null = null;
  const finest = fields[0]!.samples.level;
  for (const {samples, erosion} of fields) {
    // Patches from this level down use the field for these quads and the finer ones.
    if (samples.level >= quadLevel || samples.level === finest) {
      const reach = within + KERNEL_SPACINGS * samples.spacing;
      const {position, count} = samples;
      for (let i = 0; i < count; i++) {
        const dx = position[3 * i]! - centre.x;
        if (dx > reach || dx < -reach) continue;
        const dy = position[3 * i + 1]! - centre.y;
        const dz = position[3 * i + 2]! - centre.z;
        if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
        const value = erosion[i]!;
        found = found === null ? {low: value, high: value} : hull(found, {low: value, high: value});
      }
    }
  }
  return found;
}

/**
 * Conservative bounds of the height in a cell, in metres above the planet's radius.
 *
 * Down to the domain cut-off they follow from the snapshot alone; below it they ask the context
 * for the refinements that the cell's parent is drawn with, and no others.
 *
 * @throws {RangeError} when no patch is drawn for the cell.
 */
export function heightBounds(cell: PatchId, context: SurfaceContext): HeightBounds {
  assertPatchId(cell);
  const {planet, refinements} = context;
  const {parameters, limits, octaves, snapshot} = planet;
  const ownTiers = tiersOfLevel(cell.level, parameters);
  const parent = tiersOfLevel(cell.level === 0 ? 0 : cell.level - 1, parameters);
  const {centre, within} = cellSphere(planet, cell);
  const {x, y, z} = centre;
  const always = ownTiers.quadLevel;
  const limited = (stage: StageName, interval: Interval): Interval => ({
    low: clampToStage(limits, stage, interval.low),
    high: clampToStage(limits, stage, interval.high),
  });
  const whole = (stage: StageName): Interval => ({low: -limits[stage], high: limits[stage]});

  const global = globalBounds(planet, x, y, z, within);
  const reliefLow = reliefAt(global.low, snapshot.seaLevelMeters);
  const reliefHigh = reliefAt(global.high, snapshot.seaLevelMeters);
  const noise = (list: readonly Octave[]): Interval =>
    scaled(noiseInterval(list, always, x, y, z, within), reliefLow, reliefHigh);

  // The margin changes by at most twice the displaced distance.
  const {inland} = planet.divides.at(x, y, z);
  const drift = 2 * WARP_STRETCH * within;
  const openLeast = openShare(planet, inland + drift);
  const openMost = openShare(planet, inland - drift);

  // The detail is a mean of open ground and refined ground, so it lies within both together.
  let detail: Interval | null = null;
  if (openMost > 0) {
    const shift = grainShift(planet, x, y, z);
    const {grain} = planet;
    const hills = noiseInterval(
      octaves.open,
      always,
      x - shift * grain.x,
      y - shift * grain.y,
      z - shift * grain.z,
      within,
    );
    detail = limited('open-ground', scaled(hills, 0.3, 1));
  }
  if (openLeast < 1) {
    let refined: Interval;
    if (!parent.domain) {
      refined = sum(whole('domain'), sum(whole('sub-basin'), whole('local')));
    } else {
      const domains = planet.divides.near(x, y, z, within + levelSpacing(planet.domainSampleLevel, planet.radius));
      const domainLevel = planet.domainSampleLevel;
      let eroded: Interval | null = domains.includes(0) ? ZERO : null;
      let carved: Interval | null = domains.includes(0) ? ZERO : null;
      const cellReach = within + levelSpacing(domainLevel, planet.radius);
      for (const id of domains) {
        if (id === 0) continue;
        const domain = refinements.domain(id);
        const values = erosionInterval(domain.fields, always, centre, within);
        if (values !== null) eroded = eroded === null ? values : hull(eroded, values);
        if (!parent.subBasin) continue;
        const {position, count} = domain.fields[0]!.samples;
        const wanted = new Uint8Array(domain.outlets.length);
        for (let i = 0; i < count; i++) {
          if (domain.own[i] === 0) continue;
          const dx = position[3 * i]! - x;
          const dy = position[3 * i + 1]! - y;
          const dz = position[3 * i + 2]! - z;
          if (dx * dx + dy * dy + dz * dz <= cellReach * cellReach) wanted[domain.subBasin[i]!] = 1;
        }
        for (let subBasin = 0; subBasin < wanted.length; subBasin++) {
          if (wanted[subBasin] === 0) continue;
          const found = erosionInterval(refinements.subBasin({domain: id, subBasin}).fields, always, centre, within);
          if (found !== null) carved = carved === null ? found : hull(carved, found);
        }
      }
      refined = limited('domain', sum(noise(octaves.domain), eroded ?? ZERO));
      refined = sum(
        refined,
        parent.subBasin
          ? sum(limited('sub-basin', sum(noise(octaves.subBasin), carved ?? ZERO)), limited('local', noise(octaves.local)))
          : sum(whole('sub-basin'), whole('local')),
      );
    }
    // Ground outside the domain tier has no refined detail at all.
    if (!ownTiers.domain) refined = hull(refined, ZERO);
    detail = detail === null ? refined : hull(detail, refined);
  }
  let held = detail ?? ZERO;

  // In a valley the ground lies between the detail and the river's cut.
  for (const {from, to} of piecesNear(planet.rivers, centre, within, widestValley(planet, always))) {
    for (const {bedMeters} of [from, to]) {
      held = hull(held, limited('river', {low: bedMeters - global.high, high: bedMeters - global.low}));
    }
  }
  return {min: global.low + held.low - ROUNDING, max: global.high + held.high + ROUNDING};
}
