// Which patches are on screen, and at which level: a fixed arrangement around a place.
//
// Around the place the ground is drawn at one fixed level, the finest unless the page asks for a
// coarser one. Outside that, each ring of patches is one level coarser than the one inside it, out to
// whole cube faces, so the patches cover the planet once and every tier cut-off has patches on both
// sides, touching. Nothing here knows the camera: zooming or turning changes no level. Choosing levels
// from what is visible is sprint 11's.
//
// Two rules make the rings join without a gap. Patches that touch, at a corner too, are at most one
// level apart; and every patch knows which of its edges and corners meet a coarser one, where it
// takes the heights that one draws (`coarserEdges`).
import {
  cellAncestor,
  cellAt,
  cellNeighbor,
  cellNeighbors,
  cellChildren,
  FACE_COUNT,
  patchIdToString,
  scaleVector,
  tangentFrame,
  unitVector,
  type Direction,
  type EdgeDirection,
  type PatchId,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';

/** How far around the place the ground is drawn at the fixed level, in metres. */
export const REACH_METERS = 200;

export type Corner = 'sw' | 'se' | 'nw' | 'ne';

export type PlannedPatch = {
  readonly id: PatchId;
  /** The edges beyond which the ground is drawn one level coarser. */
  readonly coarserEdges: ReadonlySet<EdgeDirection>;
  /** The corners that a patch one level coarser touches. */
  readonly coarserCorners: ReadonlySet<Corner>;
};

export type StreamingPlan = {
  /** The unit direction of the place. */
  readonly centre: Vec3;
  /** The fixed level, drawn around the place. */
  readonly level: number;
  /** Every patch, coarsest first, by its text ID. Together they cover the planet once. */
  readonly patches: ReadonlyMap<string, PlannedPatch>;
};

const CORNERS: Readonly<Record<Corner, readonly Direction[]>> = {
  sw: ['s', 'sw', 'w'],
  se: ['s', 'se', 'e'],
  nw: ['n', 'nw', 'w'],
  ne: ['n', 'ne', 'e'],
};
const EDGES: readonly EdgeDirection[] = ['e', 'n', 'w', 's'];

/** The side of a cell at a level, in metres, on average. */
export function patchMeters(level: number, parameters: ProfileParameters): number {
  return (Math.sqrt((4 * Math.PI) / FACE_COUNT) * parameters.planetRadiusMeters) / 2 ** level;
}

/** The cells of a level within some metres of a place. */
function cellsAround(centre: Vec3, level: number, reach: number, parameters: ProfileParameters): PatchId[] {
  const steps = Math.ceil((2 * reach) / patchMeters(level, parameters));
  const {a, b, up} = tangentFrame(centre);
  const step = reach / steps / parameters.planetRadiusMeters;
  const found = new Map<string, PatchId>();
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      const id = cellAt(
        {
          x: up.x + step * (i * a.x + j * b.x),
          y: up.y + step * (i * a.y + j * b.y),
          z: up.z + step * (i * a.z + j * b.z),
        },
        level,
      );
      found.set(patchIdToString(id), id);
    }
  }
  return [...found.values()];
}

/**
 * The patches to draw around a place, with the ground there at `level`.
 *
 * @throws {RangeError} when patches are not drawn at that level.
 */
export function planAround(place: Vec3, level: number, parameters: ProfileParameters): StreamingPlan {
  if (!Number.isInteger(level) || level < 1 || level > parameters.finestPatchLevel) {
    throw new RangeError(`the fixed level is in [1, ${parameters.finestPatchLevel}], got ${level}`);
  }
  const centre = unitVector(place);
  // The cells of each level that are drawn as finer ones. From the finest up: the parents of what is
  // split below, and of its neighbours, which keeps patches that touch within one level.
  const split: Map<string, PatchId>[] = [];
  const reach = Math.max(REACH_METERS, 0.75 * patchMeters(level - 1, parameters));
  let cells = cellsAround(centre, level - 1, reach, parameters);
  for (let at = level - 1; at >= 0; at--) {
    split[at] = new Map(cells.map(id => [patchIdToString(id), id]));
    if (at === 0) break;
    const around = cells.flatMap(id => [id, ...cellNeighbors(id).flatMap(next => (next.kind === 'cell' ? [next.id] : []))]);
    cells = [...new Map(around.map(id => cellAncestor(id, at - 1)).map(id => [patchIdToString(id), id])).values()];
  }

  const patches = new Map<string, PlannedPatch>();
  for (let at = 0; at <= level; at++) {
    const existing: PatchId[] =
      at === 0
        ? Array.from({length: FACE_COUNT}, (_unused, face) => ({face, level: 0, x: 0, y: 0}))
        : [...split[at - 1]!.values()].flatMap(id => [...cellChildren(id)]);
    const names = new Set(existing.map(patchIdToString));
    const coarserTowards = (id: PatchId, direction: Direction): boolean => {
      const next = cellNeighbor(id, direction);
      return next.kind === 'cell' && !names.has(patchIdToString(next.id));
    };
    for (const id of existing) {
      const name = patchIdToString(id);
      if (split[at]?.has(name) === true) continue;
      patches.set(name, {
        id,
        coarserEdges: new Set(EDGES.filter(edge => coarserTowards(id, edge))),
        coarserCorners: new Set((Object.keys(CORNERS) as Corner[]).filter(corner => CORNERS[corner].some(way => coarserTowards(id, way)))),
      });
    }
  }
  return {centre, level, patches};
}

/** The levels on both sides of each tier cut-off, as the profile has them. */
export function cutOffPairs(parameters: ProfileParameters): readonly (readonly [below: number, from: number])[] {
  return [parameters.domainCutOffLevel, parameters.subBasinCutOffLevel].map(level => [level - 1, level] as const);
}

/** The distance along the ground between two directions, in metres. */
export function groundDistance(a: Vec3, b: Vec3, parameters: ProfileParameters): number {
  const [from, to] = [unitVector(a), scaleVector(unitVector(b), -1)];
  const chord = Math.sqrt((from.x + to.x) ** 2 + (from.y + to.y) ** 2 + (from.z + to.z) ** 2);
  return 2 * Math.asin(Math.min(1, chord / 2)) * parameters.planetRadiusMeters;
}
