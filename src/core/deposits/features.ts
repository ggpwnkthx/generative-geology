// Features as data: which faults and deposits reach a region, and their geometry today.
import type {
  Feature,
  FeaturePiece,
  FeaturePoint,
  FeatureType,
} from '../encoding/features.ts';
import {FEATURE_TYPES} from '../encoding/features.ts';
import type {BrickId, FeatureSetProduct, PatchId} from '../encoding/products.ts';
import {FEATURE_CHANNELS} from '../encoding/products.ts';
import {canonicalZero} from '../math/canonical.ts';
import {brickCenter, brickMeters} from '../partition/bricks.ts';
import {scaleVector, unitVector, type Vec3} from '../partition/geometry.ts';
import {assertPatchId} from '../partition/ids.ts';
import {length3} from '../math/roots.ts';
import {pointDirection, type Frames} from '../snapshot/frames.ts';
import {eventIdToString} from '../snapshot/ids.ts';
import {faultSides, planeCrossings} from '../terrain/faults.ts';
import {faultOffset} from '../terrain/materials.ts';
import type {Planet, PresentFault} from '../terrain/planet.ts';
import {cellSphere} from '../terrain/surface/bounds.ts';
import {linkReaches, presentLink, type PresentLink} from './place.ts';

/** A round column of ground: everything around a place between two elevations. */
export type FeatureBounds = {
  /** At the planet's radius, in metres. */
  readonly centre: Vec3;
  readonly radiusMeters: number;
  readonly lowMeters: number;
  readonly highMeters: number;
};

/** The steps a feature may have formed in, both included. Step 0 is the start of the history. */
export type AgeRange = {readonly firstStep: number; readonly lastStep: number};

export const ALL_AGES: AgeRange = {firstStep: 0, lastStep: Infinity};

/** The column that holds a surface cell, at every depth and height. */
export function cellBounds(planet: Planet, id: PatchId): FeatureBounds {
  assertPatchId(id);
  const {centre, within} = cellSphere(planet, id);
  return {centre, radiusMeters: within, lowMeters: -Infinity, highMeters: Infinity};
}

/** The column that holds a brick. */
export function brickBounds(planet: Planet, id: BrickId): FeatureBounds {
  const centre = brickCenter(id, planet.parameters);
  const radiusMeters = (brickMeters(planet.parameters) * Math.sqrt(3)) / 2;
  const elevation = length3(centre.x, centre.y, centre.z) - planet.radius;
  return {
    centre: scaleVector(unitVector(centre), planet.radius),
    radiusMeters,
    lowMeters: elevation - radiusMeters,
    highMeters: elevation + radiusMeters,
  };
}

/** A point of a feature where it formed. */
type FormedPoint = {readonly direction: Vec3; readonly elevationMeters: number; readonly radiusMeters: number};

function between(a: FormedPoint, b: FormedPoint, t: number): FormedPoint {
  const mix = (from: number, to: number): number => from + (to - from) * t;
  return {
    direction: unitVector({
      x: mix(a.direction.x, b.direction.x),
      y: mix(a.direction.y, b.direction.y),
      z: mix(a.direction.z, b.direction.z),
    }),
    elevationMeters: mix(a.elevationMeters, b.elevationMeters),
    radiusMeters: mix(a.radiusMeters, b.radiusMeters),
  };
}

/** Halvings that place a cut on a rift or a fault: 100 km come down to a tenth of a millimetre. */
const CUT_HALVINGS = 30;

/** Carries a line forward to today, cut wherever a rift has parted it since. */
function presentRuns(
  frames: Frames,
  crust: number,
  step: number,
  line: readonly FormedPoint[],
): {crust: number; upliftMeters: number; points: FormedPoint[]}[] {
  const runs: {crust: number; upliftMeters: number; points: FormedPoint[]}[] = [];
  const add = (point: FormedPoint, starts: boolean): number => {
    const today = frames.toPresent(crust, step, point.direction);
    const placed = {...point, direction: today.direction, elevationMeters: point.elevationMeters + today.upliftMeters};
    if (starts) runs.push({crust: today.crust, upliftMeters: today.upliftMeters, points: [placed]});
    else runs[runs.length - 1]!.points.push(placed);
    return today.crust;
  };
  const sideOf = (point: FormedPoint): number => frames.toPresent(crust, step, point.direction).crust;
  let from = line[0]!;
  let side = add(from, true);
  for (const to of line.slice(1)) {
    while (sideOf(to) !== side) {
      let [here, there] = [0, 1];
      for (let i = 0; i < CUT_HALVINGS; i++) {
        const middle = (here + there) / 2;
        if (sideOf(between(from, to, middle)) === side) here = middle;
        else there = middle;
      }
      add(between(from, to, here), false);
      from = between(from, to, there);
      side = add(from, true);
    }
    add(to, false);
    from = to;
  }
  return runs;
}

/** The most a straight line between two points may miss of how a fault's offset fades, in metres. */
const FADE_ERROR_METERS = 0.25;
/** Sides of a fault this little apart, far out where its offset has faded, are not cut. */
const LEAST_JUMP_METERS = 0.001;

/** A part of a run on one side of every fault, moved as the faults moved it there. */
type MovedPart = {readonly points: FormedPoint[]; leastOffset: number; mostOffset: number};

/**
 * Moves a run of today as the faults since have moved its rock, and cuts it where one crosses it: the
 * two ends at a cut are one place on the ground, at the elevations of the two sides.
 *
 * `follow` adds points where the offset fades too unevenly for a straight line, which only a line
 * whose points have elevations of their own needs.
 *
 * The cut is where the line crosses. Where a fault passes beside the line and through the wall alone, what
 * lies beyond it has no part of its own; a query finds it all the same.
 */
function movedParts(points: readonly FormedPoint[], faults: readonly PresentFault[], radius: number, follow: boolean): MovedPart[] {
  const onGround = ({direction}: FormedPoint): Vec3 => scaleVector(direction, radius);
  const offsetAt = (point: FormedPoint): number => {
    const {x, y, z} = onGround(point);
    return faultOffset(faults, x, y, z);
  };
  const sidesOf = (point: FormedPoint): string => faultSides(faults, onGround(point));
  // A cubic that fades by `throwMeters` over `reachMeters` bends by at most six throws over its square.
  let step = Infinity;
  for (const {throwMeters, reachMeters} of faults) {
    const own = reachMeters * Math.sqrt((8 * FADE_ERROR_METERS) / (6 * throwMeters * faults.length));
    if (own < step) step = own;
  }

  const parts: MovedPart[] = [];
  const add = (point: FormedPoint, starts: boolean, listed: boolean): void => {
    const offset = offsetAt(point);
    if (starts) parts.push({points: [], leastOffset: offset, mostOffset: offset});
    const part = parts[parts.length - 1]!;
    if (offset < part.leastOffset) part.leastOffset = offset;
    if (offset > part.mostOffset) part.mostOffset = offset;
    if (listed) part.points.push({...point, elevationMeters: point.elevationMeters + offset});
  };
  add(points[0]!, true, true);
  for (let i = 1; i < points.length; i++) {
    const [from, to] = [points[i - 1]!, points[i]!];
    const at = (t: number): FormedPoint => (t === 0 ? from : t === 1 ? to : between(from, to, t));
    const [a, b] = [onGround(from), onGround(to)];
    const length = length3(b.x - a.x, b.y - a.y, b.z - a.z);
    /** Goes on from `start` to `end`, both on one side. */
    const run = (start: number, end: number): void => {
      const steps = Math.floor(((end - start) * length) / step) + 1;
      for (let k = 1; k < steps; k++) add(at(start + ((end - start) * k) / steps), false, follow);
      add(at(end), false, true);
    };
    // Between two crossings the line stays on one side, so the middles show every change of sides.
    const crossings = [0, ...planeCrossings(faults, a, b), 1];
    const probes = [0, ...crossings.slice(1).map((t, k) => (crossings[k]! + t) / 2), 1];
    let start = 0;
    let here = 0;
    for (const next of probes.slice(1)) {
      while (sidesOf(at(next)) !== sidesOf(at(here))) {
        const side = sidesOf(at(here));
        let there = next;
        for (let k = 0; k < CUT_HALVINGS; k++) {
          const middle = (here + there) / 2;
          if (sidesOf(at(middle)) === side) here = middle;
          else there = middle;
        }
        if (Math.abs(offsetAt(at(there)) - offsetAt(at(here))) > LEAST_JUMP_METERS) {
          run(start, here);
          add(at(there), true, true);
          start = there;
        }
        here = there;
      }
      here = next;
    }
    run(start, 1);
  }
  return parts;
}

/** A feature, and the lines a search finds it by: not cut at faults, since what they moved overlaps. */
type Found = {readonly feature: Feature; readonly links: readonly PresentLink[]};

/** The straight parts of a run at the planet's radius. A single point is a part of its own. */
function linksOf(
  radius: number,
  run: {crust: number; points: readonly FormedPoint[]},
  lowMeters: number,
  highMeters: number,
  widthMeters: number,
  faults: readonly PresentFault[],
): PresentLink[] {
  const line = run.points.map(({direction}) => scaleVector(direction, radius));
  const ends = line.length === 1 ? [line[0]!, line[0]!] : line;
  return ends.slice(1).map((to, k) => presentLink(run.crust, ends[k]!, to, widthMeters, lowMeters, highMeters, faults));
}

function pieceOf(
  radius: number,
  run: {crust: number; points: FormedPoint[]},
  lowMeters: number,
  highMeters: number,
  atElevation: boolean,
): FeaturePiece {
  const points = run.points.map(({direction, elevationMeters, radiusMeters}): FeaturePoint => {
    const {x, y, z} = scaleVector(direction, atElevation ? radius + elevationMeters : radius);
    return {x, y, z, radiusMeters};
  });
  return {crust: run.crust, lowMeters: canonicalZero(lowMeters), highMeters: canonicalZero(highMeters), points};
}

function allFeatures(planet: Planet): Found[] {
  const {snapshot, frames, radius} = planet;
  const found: Found[] = [];
  for (const event of snapshot.events) {
    if (event.kind !== 'fault') continue;
    const line = event.trace.map(point => ({direction: pointDirection(point), elevationMeters: 0, radiusMeters: 0}));
    // It has no lower or upper end, so a younger fault that crosses it changes nothing here.
    const runs = presentRuns(frames, event.crust, event.id.step, line);
    found.push({
      feature: {
        id: eventIdToString(event.id),
        type: 'fault',
        ...event.id,
        pieces: runs.map(run => pieceOf(radius, run, -Infinity, Infinity, false)),
      },
      links: runs.flatMap(run => linksOf(radius, run, -Infinity, Infinity, 0, [])),
    });
  }
  for (const {id, deposit, shape, faults} of planet.deposits) {
    const {owner, crust, shape: form} = deposit;
    const {step, ordinal} = owner.event;
    const pieces: FeaturePiece[] = [];
    const links: PresentLink[] = [];
    const passages = form.kind === 'passages';
    const add = (line: readonly FormedPoint[], low: number, high: number, width: number): void => {
      for (const run of presentRuns(frames, crust, step, line)) {
        const lowMeters = low + run.upliftMeters;
        const highMeters = high + run.upliftMeters;
        links.push(...linksOf(radius, run, lowMeters, highMeters, width, faults));
        if (faults.length === 0) {
          pieces.push(pieceOf(radius, run, lowMeters, highMeters, passages));
          continue;
        }
        for (const {points, leastOffset, mostOffset} of movedParts(run.points, faults, radius, passages)) {
          let [lowest, highest] = [lowMeters + leastOffset, highMeters + mostOffset];
          if (passages) {
            // A part of a passage has its own ends, and a sloping one is not as low or high as the whole.
            [lowest, highest] = [Infinity, -Infinity];
            for (const {elevationMeters, radiusMeters} of points) {
              if (elevationMeters - radiusMeters < lowest) lowest = elevationMeters - radiusMeters;
              if (elevationMeters + radiusMeters > highest) highest = elevationMeters + radiusMeters;
            }
          }
          pieces.push(pieceOf(radius, {crust: run.crust, points}, lowest, highest, passages));
        }
      }
    };
    if (form.kind === 'sheet') {
      const radiusMeters = form.thicknessMeters / 2;
      const line = form.trace.map(point => ({direction: pointDirection(point), elevationMeters: 0, radiusMeters}));
      add(line, form.bottomMeters, form.topMeters, shape.links[0]!.widthMeters);
    } else {
      const nodes = form.nodes.map(({point, elevationMeters, radiusMeters}) => ({
        direction: pointDirection(point),
        elevationMeters,
        radiusMeters,
      }));
      // The shape lists each node as a chamber first and the links after; a linked node needs no
      // piece of its own.
      shape.links.forEach((link, i) => {
        const pair = form.links[i - nodes.length];
        if (pair === undefined && form.links.some(ends => ends.includes(i))) return;
        const line = pair === undefined ? [nodes[i]!] : [nodes[pair[0]]!, nodes[pair[1]]!];
        add(line, link.lowMeters, link.highMeters, link.widthMeters);
      });
    }
    const type: FeatureType = owner.kind === 'network' ? 'cavity' : owner.family;
    found.push({feature: {id, type, step, ordinal, pieces}, links});
  }
  return found;
}

/**
 * The faults and deposits that reach a column of ground, as the planet formed them, in order of age
 * and then of ID.
 *
 * A feature that a rift or a younger fault has split is one feature with a piece on each side, and is
 * returned whole when either is reached. The test is conservative by a few metres; right beside a
 * younger fault it is so by the fault's throw as well. Rifts are not listed: they are
 * where crust ends, not something in it.
 *
 * It looks at every feature of the planet, which is right for the slice; sprint 15 brings an index.
 */
export function queryFeatures(
  bounds: FeatureBounds,
  types: readonly FeatureType[],
  ages: AgeRange,
  planet: Planet,
): Feature[] {
  const {centre, radiusMeters, lowMeters, highMeters} = bounds;
  const reached = allFeatures(planet).filter(
    ({feature, links}) =>
      types.includes(feature.type) &&
      feature.step >= ages.firstStep &&
      feature.step <= ages.lastStep &&
      // Compared at the planet's radius; the elevations are compared on their own.
      links.some(link => linkReaches(link, centre, radiusMeters, lowMeters, highMeters)),
  );
  return reached
    .map(({feature}) => feature)
    .sort((a, b) => a.step - b.step || a.ordinal - b.ordinal || (a.id < b.id ? -1 : 1));
}

/**
 * The feature set of a surface cell: every type, every age, every depth. A pure function of the
 * planet and the cell; digging does not change it.
 */
export function requestFeatures(id: PatchId, planet: Planet): FeatureSetProduct {
  const features = queryFeatures(cellBounds(planet, id), FEATURE_TYPES, ALL_AGES, planet);
  return {type: 'features', id, channels: FEATURE_CHANNELS, features};
}
