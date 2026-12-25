// Named places of the slice, and a store its tests share within one file.
import {pointDirection, surfaceContext, type DomainRefinement, type SubBasinRefinement, type SurfaceContext, type Vec3} from '../../../src/core/index.ts';
import {openSlice} from './index.ts';

export const UPLAND = 1;
export const LOWLAND = 2;

/** Metres to a degree of latitude at the planet's radius. */
export const METERS_PER_DEGREE = (6_371_000 * Math.PI) / 180;

/** The unit direction of a latitude and longitude in degrees. */
export function place(latitude: number, longitude: number): Vec3 {
  return pointDirection([latitude, longitude]);
}

/** Directions along a straight line on the map, ends included. */
export function line(from: readonly [number, number], to: readonly [number, number], steps: number): Vec3[] {
  return Array.from({length: steps + 1}, (_, i) =>
    place(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps),
  );
}

/** A fresh context that keeps its refinements, and the store it keeps them in. */
export function sliceContext(): SurfaceContext & {store: Map<string, DomainRefinement | SubBasinRefinement>} {
  const store = new Map<string, DomainRefinement | SubBasinRefinement>();
  return {...surfaceContext(openSlice(), store), store};
}
