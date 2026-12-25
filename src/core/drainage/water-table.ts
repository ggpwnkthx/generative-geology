// The water table.
import type {Planet} from '../terrain/planet.ts';
import type {Vec3} from '../partition/geometry.ts';
import {piecesNear, type RiverInfluence} from './river.ts';

/**
 * The elevation up to which rock is saturated and up to which water stands in an open space that
 * reaches it, given what `riverInfluence` finds at the place.
 *
 * In a river's valley it is the water of the river beside the place, elsewhere the sea. Where the
 * ground lies lower than this it is under open water, so the table never stands above dry ground.
 *
 * Provisional: sprint 17 derives a table that rises under the hills. Until then it is flat across a
 * valley and steps down to the sea at the valley's edge, which on the slice is far from any cavity.
 */
export function waterTable(planet: Planet, river: RiverInfluence | null): number {
  const sea = planet.snapshot.seaLevelMeters;
  if (river === null) return sea;
  const level = river.bedMeters + river.depthMeters;
  return level > sea ? level : sea;
}

/** The highest the water table may stand within `within` metres of a place at the planet's radius. */
export function highestWaterTable(planet: Planet, at: Vec3, within: number): number {
  let highest = planet.snapshot.seaLevelMeters;
  for (const {from, to} of piecesNear(planet.rivers, at, within, 0)) {
    for (const {bedMeters, depthMeters} of [from, to]) {
      if (bedMeters + depthMeters > highest) highest = bedMeters + depthMeters;
    }
  }
  return highest;
}
