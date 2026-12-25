// Shared by the partition tests: a fixed random sequence, steps of a few ulps, angles measured with
// the host's own functions, and the cube's edges and corners listed without asking the code under
// test. Host Math is fine here: these are measurements, not generation.
import {FACE_FRAMES, type Vec3} from '@planet/core';

/** The planet radius of docs/numbers.md, in metres, for tolerances stated on the ground. */
export const RADIUS = 6_371_000;

/** A repeatable sequence in [0, 1). */
export function randomSequence(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The items in another order, which the sequence decides. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** A direction spread evenly over the sphere. */
export function randomDirection(random: () => number): Vec3 {
  const z = 2 * random() - 1;
  const longitude = 2 * Math.PI * random();
  const ring = Math.sqrt(1 - z * z);
  return {x: ring * Math.cos(longitude), y: ring * Math.sin(longitude), z};
}

const word = new DataView(new ArrayBuffer(8));

/** The double `steps` representable values away from `value`, away from zero when positive. */
export function stepUlps(value: number, steps: number): number {
  if (value === 0) return steps * Number.MIN_VALUE;
  word.setFloat64(0, value);
  word.setBigInt64(0, word.getBigInt64(0) + BigInt(steps));
  return word.getFloat64(0);
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x};
}

/** The angle between two vectors in radians, accurate for small angles too. */
export function angleBetween(a: Vec3, b: Vec3): number {
  const c = cross(a, b);
  return Math.atan2(Math.hypot(c.x, c.y, c.z), dot(a, b));
}

/** The signed solid angle of a spherical triangle (Van Oosterom and Strackee). */
export function triangleArea(a: Vec3, b: Vec3, c: Vec3): number {
  return 2 * Math.atan2(dot(a, cross(b, c)), 1 + dot(a, b) + dot(b, c) + dot(c, a));
}

/** A vector as text that tells every double apart, -0 from 0 included. */
export function bits(v: Vec3): string {
  return [v.x, v.y, v.z].map(value => (Object.is(value, -0) ? '-0' : String(value))).join(' ');
}

/** One of the twelve edges: two faces, and the axis that runs along the edge. */
export type CubeEdge = {readonly faces: readonly [number, number]; readonly along: Vec3};

/** The twelve pairs of faces whose axes are perpendicular, lower number first. */
export const CUBE_EDGES: readonly CubeEdge[] = FACE_FRAMES.flatMap((a, first) =>
  FACE_FRAMES.flatMap((b, second): CubeEdge[] =>
    second > first && dot(a.normal, b.normal) === 0
      ? [{faces: [first, second], along: cross(a.normal, b.normal)}]
      : [],
  ),
);

/** One of the eight corners: its sign on each axis, and the three faces that meet there. */
export type CubeCorner = {readonly signs: Vec3; readonly faces: readonly number[]};

export const CUBE_CORNERS: readonly CubeCorner[] = [-1, 1].flatMap(x =>
  [-1, 1].flatMap(y =>
    [-1, 1].map(z => {
      const signs = {x, y, z};
      return {signs, faces: [0, 1, 2, 3, 4, 5].filter(face => dot(FACE_FRAMES[face]!.normal, signs) > 0)};
    }),
  ),
);
