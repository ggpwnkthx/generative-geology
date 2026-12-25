// What the debug modes draw.
//
// The partition's own modes — faces, IDs, neighbours, face diagonals and the brick lattice — come from
// partition.ts. This file adds what belongs to the products on screen: an outline of each patch in the
// colour of its tier, its cache state or its ID, the bounds of what it draws, and the bricks that are
// loaded.
import {
  brickMeters,
  brickOrigin,
  cellCenter,
  tangentFrame,
  type BrickId,
  type PatchId,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';
import type {TimingSource} from '@planet/client';
import type {Geometry} from '../streaming/patch-geometry.ts';
import type {Placed} from '../streaming/view.ts';
import type {DebugMode} from './modes.ts';
import {idColor, lines, partitionObjects, type Stroke} from './partition.ts';

/** One patch on screen as the debug drawing sees it. */
export type DebugPatch = {readonly id: PatchId; readonly geometry: Geometry; readonly source: TimingSource};

export type Tier = 'global' | 'domain' | 'sub-basin';

const TIER_COLORS: Record<Tier, number> = {global: 0x4c6ef5, domain: 0x38d9a9, 'sub-basin': 0xffd43b};

const CACHE_COLORS: Record<TimingSource, number> = {
  'client-cache': 0x51cf66,
  'service-cache': 0x74c0fc,
  generated: 0xffa94d,
};

const BOUNDS_COLOR = 0xadb5bd;
const BRICK_COLOR = 0xff922b;

/** The tier a patch's level implies, from the profile's cut-offs. */
export function tierOf(level: number, parameters: ProfileParameters): Tier {
  if (level >= parameters.subBasinCutOffLevel) return 'sub-basin';
  return level >= parameters.domainCutOffLevel ? 'domain' : 'global';
}

/** The twelve edges of a box, from its lowest corner along three sides. */
function box(low: Vec3, sides: readonly [Vec3, Vec3, Vec3], color: number): Stroke[] {
  const corner = (index: number): Vec3 => {
    const at = {...low};
    sides.forEach((side, bit) => {
      if (((index >> bit) & 1) === 0) return;
      at.x += side.x;
      at.y += side.y;
      at.z += side.z;
    });
    return at;
  };
  return Array.from({length: 8}, (_unused, index) => index).flatMap(index =>
    [1, 2, 4].filter(bit => (index & bit) === 0).map(bit => ({points: [corner(index), corner(index + bit)], color})),
  );
}

/** A patch's vertices, measured from its anchor. */
function vertex({positions}: Geometry, index: number): Vec3 {
  return {x: positions[index * 3]!, y: positions[index * 3 + 1]!, z: positions[index * 3 + 2]!};
}

/** The edge of a patch as it is drawn, raised a little so that it shows, measured from the anchor. */
export function patchOutline({id, geometry}: DebugPatch, color: number): Stroke {
  const samples = Math.round(Math.sqrt(geometry.positions.length / 3));
  const quads = samples - 1;
  const up = cellCenter(id);
  const [first, last] = [vertex(geometry, 0), vertex(geometry, quads)];
  const lift = 0.004 * Math.sqrt((last.x - first.x) ** 2 + (last.y - first.y) ** 2 + (last.z - first.z) ** 2);
  const at = (column: number, row: number): Vec3 => {
    const {x, y, z} = vertex(geometry, row * samples + column);
    return {x: x + up.x * lift, y: y + up.y * lift, z: z + up.z * lift};
  };
  const along = Array.from({length: quads}, (_unused, step) => step);
  return {
    points: [
      ...along.map(step => at(step, 0)),
      ...along.map(step => at(quads, step)),
      ...along.map(step => at(quads - step, quads)),
      ...along.map(step => at(0, quads - step)),
      at(0, 0),
    ],
    color,
  };
}

/** The box, level with the ground, that holds every vertex a patch is drawn with. From the anchor. */
export function patchBounds({id, geometry}: DebugPatch): Stroke[] {
  const {a, b, up} = tangentFrame(cellCenter(id));
  const axes = [a, b, up] as const;
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < geometry.positions.length / 3; index++) {
    const {x, y, z} = vertex(geometry, index);
    axes.forEach((axis, at) => {
      const along = axis.x * x + axis.y * y + axis.z * z;
      low[at] = Math.min(low[at]!, along);
      high[at] = Math.max(high[at]!, along);
    });
  }
  const times = (axis: Vec3, by: number): Vec3 => ({x: axis.x * by, y: axis.y * by, z: axis.z * by});
  const corner = axes.map((axis, at) => times(axis, low[at]!)).reduce((p, q) => ({x: p.x + q.x, y: p.y + q.y, z: p.z + q.z}));
  const sides = axes.map((axis, at) => times(axis, high[at]! - low[at]!)) as [Vec3, Vec3, Vec3];
  return box(corner, sides, BOUNDS_COLOR);
}

/** Everything the enabled modes draw. It is built anew when the modes or the products change. */
export function debugObjects(
  modes: readonly DebugMode[],
  patches: readonly DebugPatch[],
  bricks: readonly BrickId[],
  parameters: ProfileParameters,
): Placed[] {
  const placed = partitionObjects(modes, parameters);
  for (const patch of patches) {
    const strokes: Stroke[] = modes.includes('bounds') ? patchBounds(patch) : [];
    // One outline per patch, coloured by whichever mode is asking: cache state, tier, or its ID.
    if (modes.includes('cache')) strokes.push(patchOutline(patch, CACHE_COLORS[patch.source]));
    else if (modes.includes('tiers')) strokes.push(patchOutline(patch, TIER_COLORS[tierOf(patch.id.level, parameters)]));
    else if (modes.includes('ids')) strokes.push(patchOutline(patch, idColor(patch.id)));
    if (strokes.length > 0) placed.push(lines(strokes, {x: 0, y: 0, z: 0}, patch.geometry.anchor));
  }
  if (modes.includes('bricks') && bricks.length > 0) {
    const side = brickMeters(parameters);
    const sides = [{x: side, y: 0, z: 0}, {x: 0, y: side, z: 0}, {x: 0, y: 0, z: side}] as const;
    placed.push(lines(bricks.flatMap(id => box(brickOrigin(id, parameters), sides, BRICK_COLOR)), brickOrigin(bricks[0]!, parameters)));
  }
  return placed;
}
