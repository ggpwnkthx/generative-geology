// The slice with one more fault, younger than every deposit. README.md says what it does to them.
//
// Derived in code, so that the hand-written files and their hashes stay as they are.
import {
  atan2,
  openPlanet,
  readSnapshot,
  surfaceContext,
  type GeoPoint,
  type GlobalSnapshot,
  type NaturalBrick,
  type Planet,
  type VolumeContext,
} from '../../../src/core/index.ts';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE, openSlice} from './index.ts';
import {place} from './places.ts';

/** The rock east of the young fault rose by this much and the rock west of it sank by as much. */
export const YOUNG_THROW_METERS = 40;
/** The offset fades to nothing this far from the fault. */
export const YOUNG_REACH_METERS = 5_000;

/** Where the young fault passes the caves: through the drained cave, west of the flooded cavity. */
export const THROUGH_CAVE = 45.0012;
/** The same for a fault through the flooded cavity, which it cuts in two. */
export const THROUGH_CAVITY = 45.0017;

/** The longitude at which the young fault cuts the split vein's western half today, near 2.67° N. */
export const THROUGH_VEIN = 45.6;

/** The young fault from north to south, where it lies today. */
const TRACE = (longitude: number): GeoPoint[] => [[2.8, THROUGH_VEIN], [2.4, THROUGH_VEIN], [0.9, longitude], [0.8, longitude]];
const CRUST = 2;
const STEP = 124;

/**
 * The slice's snapshot with a fault of step 124 that runs from north to south: across the vein, on
 * to the caves and past them along the meridian `longitude`.
 */
export function faultedSnapshot(longitude: number): GlobalSnapshot {
  const {frames} = openSlice();
  const degrees = 180 / Math.PI;
  /** A place of today as an event of the young fault's step records it, to the digits of the file. */
  const formed = (point: GeoPoint): [number, number] => {
    const {x, y, z} = frames.toCrustFrame(place(point[0], point[1]), CRUST, STEP)!.direction;
    const round = (value: number): number => Math.round(value * degrees * 1e7) / 1e7;
    return [round(atan2(z, Math.sqrt(x * x + y * y))), round(atan2(y, x))];
  };
  const data = structuredClone(SLICE_DATA.snapshot) as unknown as {name: string; events: unknown[]};
  data.name = 'slice with a young fault';
  data.events.push({
    kind: 'fault',
    // After the solution event of the same step.
    id: {step: STEP, ordinal: 1},
    crust: CRUST,
    trace: TRACE(longitude).map(formed),
    throwMeters: YOUNG_THROW_METERS,
    reachMeters: YOUNG_REACH_METERS,
  });
  return readSnapshot(data);
}

/** Opens the slice with a young fault that passes the caves at `longitude`. */
export function openFaulted(longitude: number = THROUGH_CAVE): Planet {
  return openPlanet(SLICE_DESCRIPTOR, faultedSnapshot(longitude), SLICE_DRAINAGE);
}

/** A context on that planet that keeps its refinements and natural bricks. */
export function faultedContext(longitude: number = THROUGH_CAVE): VolumeContext & {readonly naturalBricks: Map<string, NaturalBrick>} {
  return {...surfaceContext(openFaulted(longitude), new Map()), naturalBricks: new Map()};
}
