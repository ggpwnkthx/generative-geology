// Places to dig on the slice's planet that need nothing refined, for tests, demos and the page's checks.
//
// They lie in the open sea, outside the slice's domains, where an edit takes milliseconds. Tests that
// are about the slice's own ground dig its tunnels: see digging.ts.
import {brickAt, cellPoint, DEV_PARAMETERS, scaleVector, type BrickId, type DigOperation, type PatchId, type Vec3} from '@planet/core';

const RADIUS = 6_371_000;
const BRICK = DEV_PARAMETERS.brickVoxels * DEV_PARAMETERS.voxelMeters;

/** A brick 9 km under the sea, and those beside it in a row, 16 m apart. Its rock is dry and whole. */
export function deepBrick(n = 0, j = 0): BrickId {
  const {level, i, k} = brickAt({x: RADIUS - 9_000, y: 0, z: 0}, DEV_PARAMETERS);
  return {level, i, j: n, k: k + j};
}

/** A dig in the middle of one of those bricks. It changes that brick alone, and opens nothing. */
export function deepDig(n = 0, j = 0): DigOperation {
  const {i, j: across, k} = deepBrick(n, j);
  return {kind: 'dig', centre: {x: (i + 0.5) * BRICK, y: (across + 0.5) * BRICK, z: (k + 0.5) * BRICK}, radiusMeters: 2};
}

/** Which `deepDig` an operation is. */
export function digNumber({centre}: DigOperation): number {
  return Math.floor(centre.y / BRICK);
}

/** A dig where eight bricks meet: with this radius it changes all eight, the most there may be. */
export function largestDig(n = 0): DigOperation {
  const {i, j, k} = deepBrick(3 * n);
  return {kind: 'dig', centre: {x: i * BRICK, y: j * BRICK, z: k * BRICK}, radiusMeters: 14};
}

/** A dig that no world allows, because it would change more than eight bricks. */
export const TOO_LARGE: DigOperation = {...largestDig(), radiusMeters: 17};

/** A sample that the patches of every level share, and the seabed there. */
const SAMPLE = 17 / 64;
const SEABED: Vec3 = scaleVector(cellPoint({face: 0, level: 0, x: 0, y: 0}, SAMPLE, SAMPLE), RADIUS - 4_198.9);

/** A dig in the seabed. It opens patches of the three finest levels, and the sea fills it. */
export const OPENING: DigOperation = {kind: 'dig', centre: SEABED, radiusMeters: 4};

/** One of the patches `OPENING` opens. The dig is at its lower left corner. */
export const OPENED: PatchId = {face: 0, level: 17, x: SAMPLE * 2 ** 17, y: SAMPLE * 2 ** 17};

/** A smaller dig beside `OPENING` and partly inside it. It widens the opening, and digs one of its two bricks again. */
export const WIDENING: DigOperation = {kind: 'dig', centre: {...SEABED, z: SEABED.z + 3}, radiusMeters: 2};
