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
import type {Planet} from '../terrain/planet.ts';
import {cellSphere} from '../terrain/surface/bounds.ts';
import {linkReaches} from './place.ts';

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

/** Halvings that place a cut on a rift: 100 km come down to a tenth of a millimetre. */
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

type Extent = {readonly low: number; readonly high: number; readonly width: number};
type Found = {readonly feature: Feature; readonly extents: readonly Extent[]};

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
    const pieces = presentRuns(frames, event.crust, event.id.step, line).map(run =>
      pieceOf(radius, run, -Infinity, Infinity, false),
    );
    found.push({
      feature: {id: eventIdToString(event.id), type: 'fault', ...event.id, pieces},
      extents: pieces.map(() => ({low: -Infinity, high: Infinity, width: 0})),
    });
  }
  for (const {id, deposit, shape} of planet.deposits) {
    const {owner, crust, shape: form} = deposit;
    const {step, ordinal} = owner.event;
    const pieces: FeaturePiece[] = [];
    const extents: Extent[] = [];
    const add = (line: readonly FormedPoint[], low: number, high: number, width: number): void => {
      for (const run of presentRuns(frames, crust, step, line)) {
        const lowMeters = low + run.upliftMeters;
        const highMeters = high + run.upliftMeters;
        pieces.push(pieceOf(radius, run, lowMeters, highMeters, form.kind === 'passages'));
        extents.push({low: lowMeters, high: highMeters, width});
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
    found.push({feature: {id, type, step, ordinal, pieces}, extents});
  }
  return found;
}

/**
 * The faults and deposits that reach a column of ground, as the planet formed them, in order of age
 * and then of ID.
 *
 * A feature that a rift has split is one feature with a piece on each side, and is returned whole
 * when either is reached. The test is conservative by a few metres. Rifts are not listed: they are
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
  const reached = allFeatures(planet).filter(({feature, extents}) => {
    if (!types.includes(feature.type) || feature.step < ages.firstStep || feature.step > ages.lastStep) return false;
    return feature.pieces.some(({crust, points}, i) => {
      const {low, high, width} = extents[i]!;
      // Compared at the planet's radius; the elevations are compared on their own.
      const line = points.map(point => scaleVector(unitVector(point), planet.radius));
      const ends = line.length === 1 ? [line[0]!, line[0]!] : line;
      return ends.slice(1).some((to, k) =>
        linkReaches(
          {crust, from: ends[k]!, to, widthMeters: width, lowMeters: low, highMeters: high},
          centre,
          radiusMeters,
          lowMeters,
          highMeters,
        ),
      );
    });
  });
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
