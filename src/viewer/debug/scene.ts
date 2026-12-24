// What the debug modes draw.
//
// The modes exist to make the partition visible: faces, IDs, neighbours, face diagonals, tiers,
// bounds and cache state. The partition itself arrives in sprint 04, so what is drawn here is the
// placeholder geometry — a cube around the globe for the faces and their diagonals, and outlines
// around the tiles for everything else. The point this sprint establishes is that the toggles
// exist, that they are gated, and that what they draw is a function of what the client holds.
import * as THREE from 'three';
import type {PatchId} from '@planet/core';
import type {TilePlacement} from '../src/tiles.ts';
import type {DebugMode} from './modes.ts';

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

/** A colour that is stable for an id, so two tiles never share one by accident. */
function idColor(id: PatchId): number {
  const text = `${id.face}.${id.level}.${id.x}.${id.y}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 8) & 0xffffff;
}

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

/** The six faces of the cube around the globe: a normal and the two axes that span the face. */
const CUBE_FACES: readonly {normal: readonly [number, number, number]; u: readonly [number, number, number]; v: readonly [number, number, number]}[] = [
  {normal: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1]},
  {normal: [-1, 0, 0], u: [0, 1, 0], v: [0, 0, 1]},
  {normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1]},
  {normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1]},
  {normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0]},
  {normal: [0, 0, -1], u: [1, 0, 0], v: [0, 1, 0]},
];

const FACE_COLORS = [0x4c6ef5, 0x38d9a9, 0xffd43b, 0xff8787, 0xb197fc, 0xffa94d];

/** The faces of the cube around the globe, and the diagonal of each when asked for. */
function faceLines(planetRadius: number, diagonals: boolean): THREE.Group {
  const group = new THREE.Group();
  const half = planetRadius * 0.9;
  CUBE_FACES.forEach(({normal, u, v}, index) => {
    const n = new THREE.Vector3(...normal);
    const uAxis = new THREE.Vector3(...u);
    const vAxis = new THREE.Vector3(...v);
    const centre = n.clone().multiplyScalar(half);
    const corners = [
      centre.clone().addScaledVector(uAxis, -half).addScaledVector(vAxis, -half),
      centre.clone().addScaledVector(uAxis, half).addScaledVector(vAxis, -half),
      centre.clone().addScaledVector(uAxis, half).addScaledVector(vAxis, half),
      centre.clone().addScaledVector(uAxis, -half).addScaledVector(vAxis, half),
    ];
    const color = FACE_COLORS[index] ?? 0xffffff;
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), new THREE.LineBasicMaterial({color})));
    if (diagonals) {
      group.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints([corners[0]!, corners[2]!, corners[1]!, corners[3]!]),
          new THREE.LineBasicMaterial({color}),
        ),
      );
    }
  });
  return group;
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
  globeCenter: readonly [number, number, number] = [0, 0, 0],
): THREE.Group {
  const group = new THREE.Group();
  if (modes.includes('faces') || modes.includes('face-diagonals')) {
    const faces = faceLines(planetRadius, modes.includes('face-diagonals'));
    faces.position.set(...globeCenter);
    group.add(faces);
  }

  for (const tile of tiles) {
    const {placement} = tile;
    if (modes.includes('bounds')) {
      group.add(box(tile.bounds.min, tile.bounds.max, 0x868e96));
    }
    if (modes.includes('neighbors')) {
      const size = placement.size;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const centre: readonly [number, number, number] = [
          placement.center[0] + dx * size,
          placement.center[1] + dy * size,
          placement.center[2],
        ];
        group.add(rectangle(centre, size, placement.center[2], 0x495057));
      }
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
