// The surface functions of the geology API (BUILD_PLAN.md, "Data and API").
import type {Channel, PatchId, PatchProduct} from '../../encoding/products.ts';
import {PATCH_CHANNELS} from '../../encoding/products.ts';
import {canonicalZero} from '../../math/canonical.ts';
import {scaleVector, surfaceNormal, tangentStencil, unitVector, type Vec3} from '../../partition/geometry.ts';
import {assertPatchId} from '../../partition/ids.ts';
import type {EdgeDirection} from '../../partition/neighbors.ts';
import {cellPoint} from '../../partition/quadtree.ts';
import {materialCode, rockAt} from '../materials.ts';
import {authoritativeTiers, tiersOfLevel, type SurfaceTiers} from '../tiers.ts';
import type {SurfaceContext} from './context.ts';
import {groundFunction} from './evaluate.ts';

/** One value per point for every requested channel, null for the others. */
export type SurfaceSamples = {
  /** Metres above the planet's radius: the ground, which under water is the bed. */
  readonly height: Float64Array | null;
  /** Codes of `MATERIAL_NAMES`. */
  readonly material: Uint8Array | null;
};

function sampleTiers(
  points: readonly Vec3[],
  tiers: SurfaceTiers,
  channels: readonly Channel[],
  context: SurfaceContext,
): SurfaceSamples {
  for (const channel of channels) {
    if (!PATCH_CHANNELS.includes(channel)) throw new RangeError(`the surface has no channel "${channel}"`);
  }
  const {planet, refinements} = context;
  const {radius, snapshot} = planet;
  const places = points.map(point => scaleVector(unitVector(point), radius));
  // A sphere around the batch, so that each point looks only at what can matter to one of them.
  const centre = {x: 0, y: 0, z: 0};
  for (const {x, y, z} of places) {
    centre.x += x / places.length;
    centre.y += y / places.length;
    centre.z += z / places.length;
  }
  let within = 0;
  for (const {x, y, z} of places) {
    const dx = x - centre.x;
    const dy = y - centre.y;
    const dz = z - centre.z;
    const squared = dx * dx + dy * dy + dz * dz;
    if (squared > within) within = squared;
  }
  const ground = groundFunction(planet, tiers, refinements, centre, Math.sqrt(within) + 1);

  const height = channels.includes('height') ? new Float64Array(points.length) : null;
  const material = channels.includes('material') ? new Uint8Array(points.length) : null;
  if (height === null && material === null) return {height, material};
  const sediment = materialCode('sediment');
  places.forEach(({x, y, z}, i) => {
    const {height: elevation, river} = ground(x, y, z);
    if (height !== null) height[i] = canonicalZero(elevation);
    if (material !== null) {
      const covered = elevation <= snapshot.seaLevelMeters || (river !== null && river.land === 0);
      material[i] = covered ? sediment : rockAt(planet, x, y, z, elevation);
    }
  });
  return {height, material};
}

/**
 * The authoritative surface at some directions: every tier and every octave, whatever is being
 * drawn. Collision, digging and saves use only this.
 *
 * The value at a point does not depend on the other points.
 */
export function sampleSurfaceBatch(
  points: readonly Vec3[],
  channels: readonly Channel[],
  context: SurfaceContext,
): SurfaceSamples {
  return sampleTiers(points, authoritativeTiers(context.planet.parameters), channels, context);
}

/**
 * The surface as patches of a level draw it: the level fixes the tiers, and leaves out what its
 * quads are too coarse for. For rendering only. At the finest level it is the authoritative one.
 */
export function sampleSurfaceLod(
  points: readonly Vec3[],
  level: number,
  channels: readonly Channel[],
  context: SurfaceContext,
): SurfaceSamples {
  return sampleTiers(points, tiersOfLevel(level, context.planet.parameters), channels, context);
}

/** The grid of a patch, row by row: x along a row, y from row to row. */
export function patchPoints(id: PatchId, quads: number): Vec3[] {
  const points: Vec3[] = [];
  for (let row = 0; row <= quads; row++) {
    for (let column = 0; column <= quads; column++) points.push(cellPoint(id, column / quads, row / quads));
  }
  return points;
}

/**
 * Generates a render patch.
 *
 * @throws {RangeError} when no such patch is drawn, or a channel does not exist on the surface.
 */
export function requestPatch(id: PatchId, channels: readonly Channel[], context: SurfaceContext): PatchProduct {
  assertPatchId(id);
  const quads = context.planet.parameters.patchQuads;
  const samples = sampleSurfaceLod(patchPoints(id, quads), id.level, channels, context);
  const edge = (direction: EdgeDirection): Float64Array => coarserEdgeHeights(id, direction, context);
  const coarserEdges =
    samples.height === null || id.level === 0 ? null : {e: edge('e'), n: edge('n'), w: edge('w'), s: edge('s')};
  return {
    type: 'patch',
    id,
    channels: PATCH_CHANNELS.filter(channel => channels.includes(channel)),
    quads,
    coarserEdges,
    ...samples,
  };
}

/**
 * The heights along one edge of a patch as its neighbour one level coarser draws them, in the
 * order the patch's own samples run (x or y ascending).
 *
 * Two levels never have the same heights, least of all across a tier cut-off. A patch that uses
 * these along the edge closes the gap: every other sample is the neighbour's own, bit for bit, and
 * the ones between are halfway along the neighbour's quads.
 */
export function coarserEdgeHeights(id: PatchId, edge: EdgeDirection, context: SurfaceContext): Float64Array {
  assertPatchId(id);
  if (id.level === 0) throw new RangeError('a level 0 patch has no coarser neighbour');
  const quads = context.planet.parameters.patchQuads;
  const points: Vec3[] = [];
  for (let i = 0; i <= quads; i += 2) {
    const t = i / quads;
    points.push(cellPoint(id, edge === 'w' ? 0 : edge === 'e' ? 1 : t, edge === 's' ? 0 : edge === 'n' ? 1 : t));
  }
  const coarse = sampleSurfaceLod(points, id.level - 1, ['height'], context).height!;
  const heights = new Float64Array(quads + 1);
  for (let i = 0; i <= quads; i++) {
    heights[i] = i % 2 === 0 ? coarse[i / 2]! : canonicalZero((coarse[(i - 1) / 2]! + coarse[(i + 1) / 2]!) / 2);
  }
  return heights;
}

/**
 * Unit normals of the authoritative surface, from 3D positions `stepMeters` to each side. Slopes
 * and flow directions follow from them (partition/geometry.ts).
 */
export function sampleSurfaceNormals(points: readonly Vec3[], stepMeters: number, context: SurfaceContext): Vec3[] {
  const {radius} = context.planet;
  const stencils = points.flatMap(point => tangentStencil(point, stepMeters / radius));
  const {height} = sampleSurfaceBatch(stencils, ['height'], context);
  const positions = stencils.map((direction, i) => scaleVector(direction, radius + height![i]!));
  return points.map((_point, i) =>
    surfaceNormal(positions[4 * i]!, positions[4 * i + 1]!, positions[4 * i + 2]!, positions[4 * i + 3]!),
  );
}
