// Slopes, normals and flow directions, from 3D positions only.
//
// The projection in qsc.ts is continuous, but its derivative jumps along both diagonals of every
// face and across every face edge (research note 01 measures a grid line turning by about 25°).
// A slope taken from raw face-coordinate derivatives therefore creases along those lines even on a
// perfectly smooth surface. Nothing in this module accepts a face coordinate: it works on
// planet-fixed positions, so it cannot see where the faces are.
//
// The intended use for a height function is a stencil of nearby directions:
//
//   const [east, north, west, south] = tangentStencil(direction, step);   // four unit vectors
//   … evaluate the surface radius at each and scale the direction by it …
//   const normal = surfaceNormal(east, north, west, south);
//   const flow = flowDirection(normal, direction);
import {canonicalZero} from '../math/canonical.ts';
import {length3} from '../math/roots.ts';

/**
 * A vector in the planet-fixed frame: right-handed, origin at the planet's centre, +z through the
 * north pole, +x through latitude 0, longitude 0. A direction is dimensionless; a position is in
 * metres.
 */
export type Vec3 = {readonly x: number; readonly y: number; readonly z: number};

/** An orthonormal right-handed frame at a direction: `a` × `b` = `up`. */
export type TangentFrame = {readonly a: Vec3; readonly b: Vec3; readonly up: Vec3};

/**
 * |z| above which the tangent frame is built from the x axis instead of the pole, where east is
 * undefined. The switch turns the frame, not anything computed through it: a normal, a slope and a
 * flow direction do not depend on which tangent axes were used, beyond the stencil's own O(step²).
 */
const POLAR_LIMIT = 0.9;

/**
 * The slope below which a surface counts as flat, as rise over run.
 *
 * A position near the planet's surface is rounded to about 1e-9 m, so a slope measured across a
 * one-metre stencil carries noise of about 1e-9. Below ten times that a downhill direction would
 * be rounding, not terrain.
 */
export const FLAT_SLOPE = 1e-8;

function vector(x: number, y: number, z: number): Vec3 {
  return {x: canonicalZero(x), y: canonicalZero(y), z: canonicalZero(z)};
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return vector(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

/**
 * The vector scaled to unit length. The unit vector of a position is its local "up".
 *
 * @throws {RangeError} for a zero vector or one that is not finite.
 */
export function unitVector(v: Vec3): Vec3 {
  const size = length3(v.x, v.y, v.z);
  if (!(size > 0 && size < Infinity)) throw new RangeError('a zero or non-finite vector has no direction');
  return vector(v.x / size, v.y / size, v.z / size);
}

/** The vector times a number: a unit direction times a radius in metres is a position. */
export function scaleVector(v: Vec3, factor: number): Vec3 {
  return vector(v.x * factor, v.y * factor, v.z * factor);
}

/**
 * A tangent frame at a direction: `a` is east and `b` is north, except near the poles (|z| > 0.9),
 * where they are two other perpendicular tangents.
 */
export function tangentFrame(direction: Vec3): TangentFrame {
  const up = unitVector(direction);
  const reference: Vec3 = Math.abs(up.z) > POLAR_LIMIT ? {x: 1, y: 0, z: 0} : {x: 0, y: 0, z: 1};
  const a = unitVector(cross(reference, up));
  return {a, b: unitVector(cross(up, a)), up};
}

/**
 * Four directions around a direction, in the order `surfaceNormal` takes them: +a, +b, -a, -b of
 * the tangent frame, each `step` tangent units away (about `step` radians).
 *
 * @throws {RangeError} unless 0 < step ≤ 1.
 */
export function tangentStencil(direction: Vec3, step: number): readonly [Vec3, Vec3, Vec3, Vec3] {
  if (!(step > 0 && step <= 1)) throw new RangeError(`the stencil step must be in (0, 1], got ${step}`);
  const {a, b, up} = tangentFrame(direction);
  const offset = (axis: Vec3, amount: number): Vec3 =>
    unitVector({x: up.x + axis.x * amount, y: up.y + axis.y * amount, z: up.z + axis.z * amount});
  return [offset(a, step), offset(b, step), offset(a, -step), offset(b, -step)];
}

/**
 * The unit normal of the surface through four positions around a point, given counter-clockwise as
 * seen from outside the planet: the cross product of the two chords.
 *
 * The four may come from `tangentStencil` or be a grid sample's neighbours, but only the stencil
 * is symmetric about its point everywhere. Grid neighbours bend at a face diagonal, which leaves a
 * first-order error there, so use the stencil for anything that is shaded or routed.
 *
 * @throws {RangeError} when the chords are parallel or zero.
 */
export function surfaceNormal(east: Vec3, north: Vec3, west: Vec3, south: Vec3): Vec3 {
  return unitVector(
    cross(
      {x: east.x - west.x, y: east.y - west.y, z: east.z - west.z},
      {x: north.x - south.x, y: north.y - south.y, z: north.z - south.z},
    ),
  );
}

/**
 * The gradient of height over the ground: a vector tangent to the sphere that points uphill, whose
 * length is rise over run.
 *
 * `up` is the direction of the point, or its position. A plane with normal N rises by
 * -(N·t)/(N·up) along a tangent t, and `up - N/(N·up)` is the tangent vector with that product.
 *
 * @throws {RangeError} when the surface is vertical or overhangs, which no height function does.
 */
export function surfaceGradient(normal: Vec3, up: Vec3): Vec3 {
  const vertical = unitVector(up);
  const outward = dot(normal, vertical);
  if (!(outward > 0)) throw new RangeError('a surface that is vertical or overhangs has no height gradient');
  return vector(
    vertical.x - normal.x / outward,
    vertical.y - normal.y / outward,
    vertical.z - normal.z / outward,
  );
}

/** The slope as rise over run: the tangent of the angle between the surface and the horizontal. */
export function surfaceSlope(normal: Vec3, up: Vec3): number {
  const gradient = surfaceGradient(normal, up);
  return length3(gradient.x, gradient.y, gradient.z);
}

/**
 * The unit tangent vector pointing straight downhill, or null where the slope is below
 * `FLAT_SLOPE` and there is no downhill.
 */
export function flowDirection(normal: Vec3, up: Vec3): Vec3 | null {
  const gradient = surfaceGradient(normal, up);
  const slope = length3(gradient.x, gradient.y, gradient.z);
  if (slope < FLAT_SLOPE) return null;
  return scaleVector(gradient, -1 / slope);
}
