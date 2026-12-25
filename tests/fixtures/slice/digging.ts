// Digging on the slice: its tunnels as digs, and the service's part of applying them.
import {
  NO_EDITS,
  applyEdit,
  brickOrigin,
  brickIdToString,
  length3,
  scaleVector,
  withEdit,
  type BrickId,
  type DigOperation,
  type EditResult,
  type NaturalBrick,
  type Vec3,
  type VolumeContext,
  type VolumeEdits,
} from '../../../src/core/index.ts';
import {SLICE_TUNNELS} from './index.ts';
import {place, sliceContext} from './places.ts';

const RADIUS = 6_371_000;

/** The planet-fixed position of a latitude and longitude in degrees at an elevation in metres. */
export function at(latitude: number, longitude: number, elevationMeters: number): Vec3 {
  return scaleVector(place(latitude, longitude), RADIUS + elevationMeters);
}

/** Positions along a chain of straight lines, no further apart than `spacing` metres. */
export function alongPath(path: readonly Vec3[], spacing: number): Vec3[] {
  const points = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    // Not `Math.hypot`: engines round it differently, and the cross-runtime harness digs these too.
    const steps = Math.ceil(length3(b.x - a.x, b.y - a.y, b.z - a.z) / spacing);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      points.push({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t});
    }
  }
  return points;
}

/** Digs along a chain of lines, one radius apart. */
export function digsAlong(path: readonly Vec3[], radiusMeters: number): DigOperation[] {
  return alongPath(path, radiusMeters).map(centre => ({kind: 'dig', centre, radiusMeters}));
}

/** The axis of one of the slice's tunnels. */
export function tunnelPath(name: string): Vec3[] {
  return SLICE_TUNNELS.find(tunnel => tunnel.name === name)!.path.map(([latitude, longitude, elevation]) =>
    at(latitude, longitude, elevation),
  );
}

/** One of the slice's tunnels as digs, from its first point on. */
export function tunnelDigs(name: string): DigOperation[] {
  return digsAlong(tunnelPath(name), SLICE_TUNNELS.find(tunnel => tunnel.name === name)!.radiusMeters);
}

/** A slice context that keeps its refinements and natural bricks. */
export function volumeContext(): ReturnType<typeof sliceContext> & {naturalBricks: Map<string, NaturalBrick>} {
  return {...sliceContext(), naturalBricks: new Map()};
}

/** Applies digs one after another, naming the body each leaves `body-<n>`. */
export function dig(
  context: VolumeContext,
  digs: readonly DigOperation[],
  before: VolumeEdits = NO_EDITS,
): {edits: VolumeEdits; results: EditResult[]} {
  let edits = before;
  const results = digs.map(operation => {
    const result = applyEdit(operation, {...context, edits});
    edits = withEdit(edits, operation, result, `body-${edits.digs.length}`);
    return result;
  });
  return {edits, results};
}

/** The centres of a brick's voxels, in the order of its arrays. */
export function voxelCentres(id: BrickId, context: VolumeContext): Vec3[] {
  const {parameters} = context.planet;
  const {brickVoxels, voxelMeters} = parameters;
  const {x, y, z} = brickOrigin(id, parameters);
  return Array.from({length: brickVoxels ** 3}, (_, index) => ({
    x: x + ((index % brickVoxels) + 0.5) * voxelMeters,
    y: y + ((Math.floor(index / brickVoxels) % brickVoxels) + 0.5) * voxelMeters,
    z: z + (Math.floor(index / brickVoxels ** 2) + 0.5) * voxelMeters,
  }));
}

/** The text IDs of bricks, sorted. */
export function names(ids: readonly BrickId[]): string[] {
  return ids.map(brickIdToString).sort();
}
