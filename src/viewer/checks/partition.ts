// The partition's acceptance items as short checks that run anywhere the core does: in the page, in
// `bun run demo:04`, and in the tests.
//
// They are not a copy of tests/partition, which goes much further. They are here so that a reader
// sees the items hold in the browser they are looking at. Each returns what it found and throws when
// the item does not hold.
import {
  brickAt,
  brickHalo,
  brickIdFromString,
  brickIdToString,
  cellAt,
  cellCorners,
  cellNeighbor,
  DIRECTIONS,
  FACE_COUNT,
  FACE_FRAMES,
  flowDirection,
  MAX_BRICK_INDEX,
  MAX_PATCH_LEVEL,
  MIN_BRICK_INDEX,
  packBrickId,
  patchIdToString,
  projectToFace,
  qscForward,
  qscInverse,
  RELEASE_PARAMETERS,
  returnDirection,
  surfaceNormal,
  surfaceSlope,
  tangentStencil,
  unpackBrickId,
  type FacePoint,
  type Vec3,
} from '@planet/core';
import {
  angleBetween,
  bits,
  CUBE_CORNERS,
  CUBE_EDGES,
  dot,
  RADIUS,
  randomDirection,
  randomSequence,
  triangleArea,
} from '../../../tests/partition/helpers.ts';
import {exactGradient, exactNormal, positionAt} from '../../../tests/partition/surface.ts';
import {cellsAt} from '../debug/partition.ts';

function must(condition: boolean, failure: string): asserts condition {
  if (!condition) throw new Error(failure);
}

/** Forward and inverse undo each other: 4e-15 in face coordinates and 20 nm on the ground, as in qsc.test.ts. */
export function checkRoundTrip(): string {
  const random = randomSequence(1);
  const count = 12_000;
  let onFace = 0;
  let onGround = 0;
  for (let index = 0; index < count; index++) {
    const point = {face: index % FACE_COUNT, u: 2 * random() - 1, v: 2 * random() - 1};
    const back = projectToFace(qscInverse(point), point.face);
    onFace = Math.max(onFace, Math.abs(back.u - point.u), Math.abs(back.v - point.v));
    const start = randomDirection(random);
    onGround = Math.max(onGround, angleBetween(start, qscInverse(qscForward(start))) * RADIUS);
  }
  must(onFace < 4e-15 && onGround < 2e-8, `a round trip is off by ${onFace} on the face and ${onGround} m on the ground`);
  return `${count.toLocaleString('en')} points come back within ${(onGround * 1e9).toFixed(1)} nm on the ground`;
}

/** Every level 4 cell has the same area, to 1e-6, measured as qsc.test.ts does it at level 5. */
export function checkAreas(): string {
  const side = 16;
  const area = (face: number, x: number, y: number, segments: number): number => {
    const at = (s: number, t: number): Vec3 => qscInverse({face, u: (2 * (x + s)) / side - 1, v: (2 * (y + t)) / side - 1});
    const share = Array.from({length: segments}, (_unused, index) => index / segments);
    const outline = [
      ...share.map(s => at(s, 0)),
      ...share.map(t => at(1, t)),
      ...share.map(s => at(1 - s, 1)),
      ...share.map(t => at(0, 1 - t)),
    ];
    const centre = at(0.5, 0.5);
    return outline.reduce((sum, point, index) => sum + triangleArea(centre, point, outline[(index + 1) % outline.length]!), 0);
  };
  const cells = cellsAt(4);
  const expected = (4 * Math.PI) / cells.length;
  let worst = 0;
  // A chord misses an area that falls with its length squared, so two meshes together cancel it.
  for (const {face, x, y} of cells) {
    worst = Math.max(worst, Math.abs((4 * area(face, x, y, 32) - area(face, x, y, 16)) / 3 / expected - 1));
  }
  must(worst < 1e-6, `a cell's area is off by ${worst} of itself`);
  return `${cells.length.toLocaleString('en')} level 4 cells have equal areas to ${worst.toExponential(0)}`;
}

/** The point of a face in a direction from its centre, with u and v held on the face. */
function onFace(face: number, towards: Vec3): FacePoint {
  const frame = FACE_FRAMES[face]!;
  return {face, u: dot(towards, frame.u), v: dot(towards, frame.v)};
}

/** Points on every cube edge and corner, from each face that meets there: same bits, same ID, every level. */
export function checkSharedPoints(): string {
  let points = 0;
  const agree = (place: string, faces: readonly number[], towards: Vec3): void => {
    const found = faces.map(face => qscInverse(onFace(face, towards)));
    must(new Set(found.map(bits)).size === 1, `the faces disagree on where ${place} is`);
    // Back through each face's own projection, which is how code on that face arrives here.
    const clamp = (value: number): number => Math.min(1, Math.max(-1, value));
    const again = faces.map(face => {
      const {u, v} = projectToFace(found[0]!, face);
      return qscInverse({face, u: clamp(u), v: clamp(v)});
    });
    for (let level = 0; level <= MAX_PATCH_LEVEL; level++) {
      const ids = new Set([...found, ...again].map(direction => patchIdToString(cellAt(direction, level))));
      must(ids.size === 1, `${place} has ${ids.size} IDs at level ${level}`);
      must(cellAt(found[0]!, level).face === Math.min(...faces), `${place} is not owned by its lowest face`);
    }
    points++;
  };
  for (const {faces, along} of CUBE_EDGES) {
    const [a, b] = [FACE_FRAMES[faces[0]]!.normal, FACE_FRAMES[faces[1]]!.normal];
    for (let step = -31; step <= 31; step++) {
      const share = step / 32;
      agree(`the edge of faces ${faces.join(' and ')} at ${share}`, faces, {
        x: a.x + b.x + along.x * share,
        y: a.y + b.y + along.y * share,
        z: a.z + b.z + along.z * share,
      });
    }
  }
  for (const {signs, faces} of CUBE_CORNERS) agree(`the corner of faces ${faces.join(', ')}`, faces, signs);
  return `${points} points on 12 edges and 8 corners have one ID each from every adjoining face, at ${MAX_PATCH_LEVEL + 1} levels`;
}

/** Every neighbour of every level 3 cell touches it, and leads back. */
export function checkNeighbors(): string {
  const cells = cellsAt(3);
  let links = 0;
  let missing = 0;
  for (const id of cells) {
    const own = cellCorners(id).map(bits);
    for (const direction of DIRECTIONS) {
      const neighbor = cellNeighbor(id, direction);
      if (neighbor.kind === 'missing') {
        missing++;
        continue;
      }
      const shared = cellCorners(neighbor.id).map(bits).filter(corner => own.includes(corner)).length;
      must(shared === direction.length % 2 + 1, `${patchIdToString(id)} shares ${shared} corners with its ${direction} neighbour`);
      const back = cellNeighbor(neighbor.id, returnDirection(direction, neighbor.turns));
      must(back.kind === 'cell' && patchIdToString(back.id) === patchIdToString(id), `${patchIdToString(id)}: ${direction} does not lead back`);
      links++;
    }
  }
  must(missing === 24, `${missing} diagonals are missing, not three at each of eight corners`);
  return `${links.toLocaleString('en')} neighbours of ${cells.length} cells touch them and lead back; ${missing} diagonals do not exist`;
}

/** Heights in metres far beyond any the planet will have: bricks.test.ts says why these. */
const HEIGHTS = [90_000, 0, -110_000];

/** Brick IDs survive packing at the extremes, in 60 bits. */
export function checkBrickIds(): string {
  const random = randomSequence(41);
  const directions = [
    ...FACE_FRAMES.map(frame => frame.normal),
    ...CUBE_CORNERS.map(({signs, faces}) => qscInverse(onFace(faces[0]!, signs))),
    ...Array.from({length: 200}, () => randomDirection(random)),
  ];
  const onGround = directions.flatMap(direction =>
    HEIGHTS.map(height => {
      const radius = RADIUS + height;
      return brickAt({x: direction.x * radius, y: direction.y * radius, z: direction.z * radius}, RELEASE_PARAMETERS);
    }),
  );
  const ends = [MIN_BRICK_INDEX, MAX_BRICK_INDEX];
  const corners = ends.flatMap(i => ends.flatMap(j => ends.map(k => ({level: 0, i, j, k}))));
  const bricks = [...onGround.flatMap(id => [id, ...brickHalo(id)]), ...corners];
  let widest = 0;
  for (const id of bricks) {
    const packed = packBrickId(id);
    const text = brickIdToString(id);
    must(brickIdToString(unpackBrickId(packed)) === text && packBrickId(brickIdFromString(text)) === packed, `${text} does not survive`);
    const back = unpackBrickId(packed);
    must(back.i === id.i && back.j === id.j && back.k === id.k && back.level === 0, `${text} comes back as another brick`);
    widest = Math.max(widest, packed.toString(2).length);
  }
  must(widest <= 60, `an ID needs ${widest} bits, more than the 60 documented`);
  return `${bricks.length.toLocaleString('en')} brick IDs from -110 km to +90 km and at the lattice's corners survive, in ${widest} bits`;
}

/** Normals, slopes and flow on a smooth surface are exact beside every face diagonal and edge. */
export function checkCreases(): string {
  const tolerance = 1e-9;
  let worst = 0;
  let points = 0;
  const look = (direction: Vec3): void => {
    const [east, north, west, south] = tangentStencil(direction, 1e-6);
    const normal = surfaceNormal(positionAt(east), positionAt(north), positionAt(west), positionAt(south));
    const gradient = exactGradient(direction);
    const slope = Math.hypot(gradient.x, gradient.y, gradient.z);
    const flow = flowDirection(normal, direction);
    must(flow !== null, 'a slope has no flow direction');
    worst = Math.max(
      worst,
      angleBetween(normal, exactNormal(direction)),
      Math.abs(surfaceSlope(normal, direction) - slope),
      angleBetween(flow, {x: -gradient.x, y: -gradient.y, z: -gradient.z}) * slope,
    );
    points++;
  };
  for (let face = 0; face < FACE_COUNT; face++) {
    for (let step = -9; step <= 9; step++) {
      const at = step / 10;
      for (const offset of [-1e-5, -2e-7, 0, 2e-7, 1e-5]) {
        look(qscInverse({face, u: at + offset, v: at}));
        look(qscInverse({face, u: at + offset, v: -at}));
      }
      // Each edge is looked at from inside both of its faces, so both of its sides are covered.
      for (const edge of [1, -1]) {
        for (const inside of [0, 2e-7, 1e-5]) {
          look(qscInverse({face, u: edge * (1 - inside), v: at}));
          look(qscInverse({face, u: at, v: edge * (1 - inside)}));
        }
      }
    }
  }
  must(worst < tolerance, `a normal, slope or flow direction is off by ${worst} at a diagonal or an edge`);
  return `normals, slopes and flow at ${points.toLocaleString('en')} points on and beside diagonals and edges are exact to ${worst.toExponential(0)}`;
}
