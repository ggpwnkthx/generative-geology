// What the debug modes draw.
//
// The partition's own modes — faces, IDs, neighbours, face diagonals and the brick lattice — are
// drawn on the globe by partition.ts. This file adds what belongs to the tiles on the sheet: tiers,
// bounds and cache state, and an outline in each tile's ID colour, which is the colour its cell has
// on the globe.
import * as THREE from 'three';
import type {PatchId, ProfileParameters} from '@planet/core';
import type {TilePlacement} from '../src/tiles.ts';
import type {DebugMode} from './modes.ts';
import {idColor, partitionObjects} from './partition.ts';

/** One tile as the debug drawing sees it. */
export type DebugTile = {
  readonly id: PatchId;
  readonly placement: TilePlacement;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  /** The tier the patch's level implies, from the profile's cut-offs. */
  readonly tier: 'global' | 'domain' | 'sub-basin' | 'local';
  readonly cacheState: 'client' | 'service' | 'generated' | 'stale';
};

const TIER_COLORS: Record<DebugTile['tier'], number> = {
  global: 0x4c6ef5,
  domain: 0x38d9a9,
  'sub-basin': 0xffd43b,
  local: 0xff8787,
};

const CACHE_COLORS: Record<DebugTile['cacheState'], number> = {
  client: 0x51cf66,
  service: 0x74c0fc,
  generated: 0xffa94d,
  stale: 0xff6b6b,
};

function rectangle(center: readonly [number, number, number], size: number, z: number, color: number): THREE.LineLoop {
  const half = size / 2;
  const [x, y] = center;
  const points = [
    new THREE.Vector3(x - half, y - half, z),
    new THREE.Vector3(x + half, y - half, z),
    new THREE.Vector3(x + half, y + half, z),
    new THREE.Vector3(x - half, y + half, z),
  ];
  return new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({color}),
  );
}

function box(min: readonly [number, number, number], max: readonly [number, number, number], color: number): THREE.LineSegments {
  const geometry = new THREE.BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const edges = new THREE.EdgesGeometry(geometry);
  geometry.dispose();
  const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({color}));
  lines.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  return lines;
}

/**
 * The objects the enabled modes draw.
 *
 * The group is rebuilt whenever the modes or the tiles change; it holds nothing else, so it can be
 * thrown away without leaving state behind.
 */
export function buildDebugGroup(
  modes: readonly DebugMode[],
  tiles: readonly DebugTile[],
  planetRadius: number,
  parameters: ProfileParameters,
  globeCenter: readonly [number, number, number] = [0, 0, 0],
): THREE.Group {
  const group = new THREE.Group();
  for (const object of partitionObjects(modes, planetRadius, globeCenter, parameters)) group.add(object);

  for (const tile of tiles) {
    const {placement} = tile;
    if (modes.includes('bounds')) {
      group.add(box(tile.bounds.min, tile.bounds.max, 0x868e96));
    }
    // One outline per tile, coloured by whichever mode is asking: cache state, tier, or its id.
    if (modes.includes('cache')) {
      group.add(rectangle(placement.center, placement.size, tile.bounds.max[2], CACHE_COLORS[tile.cacheState]));
    } else if (modes.includes('tiers')) {
      group.add(rectangle(placement.center, placement.size, tile.bounds.max[2], TIER_COLORS[tile.tier]));
    } else if (modes.includes('ids')) {
      group.add(rectangle(placement.center, placement.size, tile.bounds.max[2], idColor(tile.id)));
    }
  }
  return group;
}
