// The partition, drawn: faces, IDs, neighbours, face diagonals and the brick lattice.
//
// Nothing here knows how the sphere is divided. Every point comes from the core's own functions —
// the cells from `cellPoint`, the links from `cellNeighbors`, the bricks from `brickAt` and
// `brickOffset` — so a mistake there shows as a line in the wrong place. The strokes are plain
// data, so what a mode draws is checked without a GPU; only the last function builds an object.
import {
  DIRECTIONS,
  FACE_COUNT,
  brickAt,
  brickCenter,
  brickMeters,
  brickOffset,
  brickOrigin,
  cellAt,
  cellCenter,
  cellNeighbors,
  cellPoint,
  cellsPerSide,
  cos,
  packPatchId,
  patchIdToString,
  qscInverse,
  scaleVector,
  sin,
  tangentFrame,
  unitVector,
  type BrickId,
  type BrickSize,
  type PatchId,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';
import * as THREE from 'three';
import {toScene} from '../src/globe.ts';
import type {DebugMode} from './modes.ts';

/** The quadtree level the IDs and neighbours are drawn at: the level of the patches on screen. */
export const SHOWN_LEVEL = 2;

/** How far above the bare globe the lines run, clear of the highest placeholder ground. */
const LINE_LIFT = 0.14;

export const FACE_COLORS: readonly number[] = [0x4c6ef5, 0x38d9a9, 0xffd43b, 0xff8787, 0xb197fc, 0xffa94d];
const CROSSING_COLOR = 0xffffff;
const MISSING_COLOR = 0xff2020;

/** A line through points, in one colour. */
export type Stroke = {readonly points: readonly Vec3[]; readonly color: number};

/** A colour that is stable for an ID: a hue from its text, at one lightness that shows on ground and sky. */
export function idColor(id: PatchId): number {
  const text = patchIdToString(id);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return new THREE.Color().setHSL((hash >>> 0) / 4294967296, 0.85, 0.7).getHex();
}

/** Every cell of a level, face by face. */
export function cellsAt(level: number): PatchId[] {
  const side = cellsPerSide(level);
  return Array.from({length: FACE_COUNT * side * side}, (_unused, index) => ({
    face: Math.floor(index / (side * side)),
    level,
    x: index % side,
    y: Math.floor(index / side) % side,
  }));
}

const wholeFace = (face: number): PatchId => ({face, level: 0, x: 0, y: 0});

type CellPlace = readonly [s: number, t: number];

/** Unit directions along a straight line in a cell's own coordinates. */
function lineInCell(id: PatchId, from: CellPlace, to: CellPlace, segments: number): Vec3[] {
  return Array.from({length: segments + 1}, (_unused, index) => {
    const share = index / segments;
    return cellPoint(id, from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share);
  });
}

/** A cell's outline, held `inset` of its side inside it so that two neighbours' lines both show. */
function outline(id: PatchId, inset: number, segments: number, color: number): Stroke {
  const [low, high] = [inset, 1 - inset];
  return {
    points: [
      ...lineInCell(id, [low, low], [high, low], segments),
      ...lineInCell(id, [high, low], [high, high], segments),
      ...lineInCell(id, [high, high], [low, high], segments),
      ...lineInCell(id, [low, high], [low, low], segments),
    ],
    color,
  };
}

/** The strokes of each character, in a box 0.6 wide and 1 high: digits as on a pocket calculator. */
const SEGMENTS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 0.6, 1],
  [0.6, 0.5, 0.6, 1],
  [0.6, 0, 0.6, 0.5],
  [0, 0, 0.6, 0],
  [0, 0, 0, 0.5],
  [0, 0.5, 0, 1],
  [0, 0.5, 0.6, 0.5],
  [0.25, 0, 0.35, 0],
];
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  '0': [0, 1, 2, 3, 4, 5],
  '1': [1, 2],
  '2': [0, 1, 6, 4, 3],
  '3': [0, 1, 6, 2, 3],
  '4': [5, 6, 1, 2],
  '5': [0, 5, 6, 2, 3],
  '6': [0, 5, 4, 3, 2, 6],
  '7': [0, 1, 2],
  '8': [0, 1, 2, 3, 4, 5, 6],
  '9': [0, 1, 2, 3, 5, 6],
  '.': [7],
};

/** Digits and dots across the middle of a cell, upright along its own y axis. */
function label(id: PatchId, text: string, height: number, color: number): Stroke[] {
  const left = 0.5 - (height * (text.length - 0.4)) / 2;
  return [...text].flatMap((character, at) =>
    (GLYPHS[character] ?? []).map(index => {
      const [x0, y0, x1, y1] = SEGMENTS[index]!;
      const place = (x: number, y: number): CellPlace => [left + (at + x) * height, 0.5 + (y - 0.5) * height];
      return {points: lineInCell(id, place(x0, y0), place(x1, y1), 1), color};
    }),
  );
}

/** Each face's outline just inside its edges, and its number in the middle. */
export function faceStrokes(): Stroke[] {
  return FACE_COLORS.flatMap((color, face) => [
    outline(wholeFace(face), 0.01, 32, color),
    ...label(wholeFace(face), String(face), 0.12, color),
  ]);
}

/** Both diagonals of every face, where the projection's derivative jumps. */
export function diagonalStrokes(): Stroke[] {
  return FACE_COLORS.flatMap((color, face) => [
    {points: lineInCell(wholeFace(face), [0, 0], [1, 1], 64), color},
    {points: lineInCell(wholeFace(face), [1, 0], [0, 1], 64), color},
  ]);
}

/** One cell's outline and its ID, written face.level.x.y, all inside the cell. */
export function cellStrokes(id: PatchId): Stroke[] {
  const color = idColor(id);
  return [outline(id, 0.03, 8, color), ...label(id, `${id.face}.${id.level}.${id.x}.${id.y}`, 0.12, color)];
}

/** A cell and one of its neighbours; `to` is null for a diagonal that does not exist. */
export type Link = {readonly from: PatchId; readonly to: PatchId | null; readonly stroke: Stroke};

/**
 * Every neighbour relation of a level, once: a line between the two centres, in the face's colour
 * inside a face and white across an edge. A cell in a cube corner has a short red line instead,
 * towards the corner where it has no diagonal neighbour.
 */
export function neighborLinks(level: number): Link[] {
  return cellsAt(level).flatMap(from =>
    cellNeighbors(from).flatMap((neighbor, index): Link[] => {
      if (neighbor.kind === 'missing') {
        const direction = DIRECTIONS[index]!;
        const corner: CellPlace = [direction.includes('e') ? 1 : 0, direction.includes('n') ? 1 : 0];
        return [{from, to: null, stroke: {points: lineInCell(from, [0.5, 0.5], corner, 4), color: MISSING_COLOR}}];
      }
      const to = neighbor.id;
      if (packPatchId(to) < packPatchId(from)) return [];
      const [a, b] = [cellCenter(from), cellCenter(to)];
      const points = Array.from({length: 9}, (_unused, step) => {
        const share = step / 8;
        return unitVector({x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, z: a.z + (b.z - a.z) * share});
      });
      return [{from, to, stroke: {points, color: to.face === from.face ? FACE_COLORS[from.face]! : CROSSING_COLOR}}];
    }),
  );
}

// The brick lattice. A brick is 16 m on a planet 12,742 km across, so it cannot be seen on the
// globe. What is drawn is a real piece of the lattice, magnified: the bricks the ground passes
// through around the point where faces 0, 1 and 4 meet. A lattice with seams would show them there.

/** How many bricks the piece reaches from its middle. */
const BRICK_REACH = 4;

/** The size of the piece in the scene, from its middle to its rim, and where it stands. */
const BRICK_VIEW_RADIUS = 0.36;
export const BRICK_VIEW_CENTER: readonly [number, number, number] = [0, -0.95, 0];

/** The direction the piece is taken at. */
const BRICK_ANCHOR: Vec3 = qscInverse({face: 0, u: 1, v: 1});

type LatticeParameters = BrickSize & Pick<ProfileParameters, 'planetRadiusMeters'>;

export type BrickPiece = {
  /** The brick in the middle, which holds the ground at the cube corner. */
  readonly middle: BrickId;
  /** Every brick drawn. */
  readonly bricks: readonly BrickId[];
  /** The bricks' edges, in the colour of the face each centre is on, and the cube's edges in white. Planet-fixed metres. */
  readonly strokes: readonly Stroke[];
};

function distance(a: Vec3, b: Vec3): number {
  const [x, y, z] = [a.x - b.x, a.y - b.y, a.z - b.z];
  return Math.sqrt(x * x + y * y + z * z);
}

/** A brick's corners; bit 0 of the index is x, bit 1 is y and bit 2 is z. */
function brickCorners(id: BrickId, size: BrickSize): Vec3[] {
  const low = brickOrigin(id, size);
  const side = brickMeters(size);
  return Array.from({length: 8}, (_unused, corner) => ({
    x: low.x + (corner & 1) * side,
    y: low.y + ((corner >> 1) & 1) * side,
    z: low.z + (corner >> 2) * side,
  }));
}

/** The piece of the lattice the bricks mode draws. */
export function brickPiece(parameters: LatticeParameters): BrickPiece {
  const radius = parameters.planetRadiusMeters;
  const anchor = scaleVector(BRICK_ANCHOR, radius);
  const reach = BRICK_REACH * brickMeters(parameters);
  const middle = brickAt(anchor, parameters);
  const centre: Vec3 = {x: 0, y: 0, z: 0};
  const bricks: BrickId[] = [];
  const strokes: Stroke[] = [];
  for (let di = -BRICK_REACH; di <= BRICK_REACH; di++) {
    for (let dj = -BRICK_REACH; dj <= BRICK_REACH; dj++) {
      for (let dk = -BRICK_REACH; dk <= BRICK_REACH; dk++) {
        const id = brickOffset(middle, di, dj, dk);
        const position = brickCenter(id, parameters);
        if (distance(position, anchor) > reach) continue;
        // The ground passes through a brick that has corners both below it and above it.
        const corners = brickCorners(id, parameters);
        const below = corners.filter(corner => distance(corner, centre) < radius).length;
        if (below === 0 || below === corners.length) continue;
        bricks.push(id);
        const color = FACE_COLORS[cellAt(position, 0).face]!;
        for (let corner = 0; corner < 8; corner++) {
          for (const bit of [1, 2, 4]) {
            if ((corner & bit) === 0) strokes.push({points: [corners[corner]!, corners[corner + bit]!], color});
          }
        }
      }
    }
  }
  // The three cube edges that meet here, along the ground as far as the bricks go.
  const step = 1 / (2 * radius);
  for (const place of [
    (along: number) => ({face: 0, u: 1, v: 1 - along}),
    (along: number) => ({face: 0, u: 1 - along, v: 1}),
    (along: number) => ({face: 1, u: along - 1, v: 1}),
  ]) {
    const points: Vec3[] = [];
    for (let at = 0; ; at++) {
      const point = scaleVector(qscInverse(place(at * step)), radius);
      if (distance(point, anchor) > reach) break;
      points.push(point);
    }
    strokes.push({points, color: CROSSING_COLOR});
  }
  return {middle, bricks, strokes};
}

/** Where a planet-fixed position near the anchor is in the magnified piece: ground up, tilted to the camera. */
function magnify(parameters: LatticeParameters): (position: Vec3) => readonly [number, number, number] {
  const anchor = scaleVector(BRICK_ANCHOR, parameters.planetRadiusMeters);
  const scale = BRICK_VIEW_RADIUS / (BRICK_REACH * brickMeters(parameters));
  const {a, b, up} = tangentFrame(BRICK_ANCHOR);
  const along = (axis: Vec3, v: Vec3): number =>
    scale * (axis.x * (v.x - anchor.x) + axis.y * (v.y - anchor.y) + axis.z * (v.z - anchor.z));
  return position => {
    const [ahead, height] = [along(b, position), along(up, position)];
    return [
      BRICK_VIEW_CENTER[0] + along(a, position),
      BRICK_VIEW_CENTER[1] + 0.8 * ahead + 0.6 * height,
      BRICK_VIEW_CENTER[2] - 0.6 * ahead + 0.8 * height,
    ];
  };
}

/** A small ring on the globe around the place the bricks were taken from. */
function anchorRing(): Stroke {
  const {a, b, up} = tangentFrame(BRICK_ANCHOR);
  const points = Array.from({length: 33}, (_unused, index) => {
    const [x, y] = [0.05 * cos((index / 16) * Math.PI), 0.05 * sin((index / 16) * Math.PI)];
    return unitVector({x: up.x + a.x * x + b.x * y, y: up.y + a.y * x + b.y * y, z: up.z + a.z * x + b.z * y});
  });
  return {points, color: CROSSING_COLOR};
}

/** Strokes as one object, each point put in the scene by `place` in doubles before it is rounded. */
function lines(strokes: readonly Stroke[], place: (point: Vec3) => readonly [number, number, number]): THREE.LineSegments {
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  for (const stroke of strokes) {
    color.setHex(stroke.color);
    for (let index = 1; index < stroke.points.length; index++) {
      positions.push(...place(stroke.points[index - 1]!), ...place(stroke.points[index]!));
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
  }
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    .setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({vertexColors: true}));
}

/**
 * A sphere just under the lines that hides their far side and is not itself seen. It is drawn after
 * the ground and before the lines, so it covers nothing else.
 */
function farSideMask(radius: number): THREE.Mesh {
  const mask = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 48), new THREE.MeshBasicMaterial({colorWrite: false}));
  mask.renderOrder = 1;
  return mask;
}

/** The objects the partition's modes draw, on a globe of a radius and beside it. */
export function partitionObjects(
  modes: readonly DebugMode[],
  globeRadius: number,
  globeCenter: readonly [number, number, number],
  parameters: LatticeParameters,
): THREE.Object3D[] {
  const strokes: Stroke[] = [];
  if (modes.includes('faces')) strokes.push(...faceStrokes());
  if (modes.includes('face-diagonals')) strokes.push(...diagonalStrokes());
  if (modes.includes('ids')) strokes.push(...cellsAt(SHOWN_LEVEL).flatMap(cellStrokes));
  if (modes.includes('neighbors')) strokes.push(...neighborLinks(SHOWN_LEVEL).map(link => link.stroke));
  if (modes.includes('bricks')) strokes.push(anchorRing());
  if (strokes.length === 0) return [];
  const lineRadius = globeRadius + LINE_LIFT;
  const onGlobe = lines(strokes, point => toScene(scaleVector(point, lineRadius)));
  onGlobe.renderOrder = 2;
  const mask = farSideMask(lineRadius - 0.01);
  for (const object of [onGlobe, mask]) object.position.set(...globeCenter);
  if (!modes.includes('bricks')) return [onGlobe, mask];
  return [onGlobe, mask, lines(brickPiece(parameters).strokes, magnify(parameters))];
}
