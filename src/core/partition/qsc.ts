// The quadrilateralized spherical cube (QSC): an equal-area map between the sphere and six squares.
//
// The formulas are derived here from the projection's definition, not ported. Take a face with
// outward axis n and in-face axes s and t, and look at the eighth of the face with 0 ≤ t ≤ s. Let
// θ = atan(t/s) be the azimuth, and let the face's edge s = n lie, in that azimuth, at
// n = c(θ) = cosθ / √(1 + cos²θ). The projection asks for two things:
//
//   - lines of constant v/u are great circles through the face centre, placed so that v/u is the
//     share of the eighth's area below that azimuth:
//       v/u = (12/π) ∫₀^θ (1 - c) dθ = (12/π) (θ - asin(sinθ/√2));
//   - along such a line, u² is the share of the area inside:
//       u² = (1 - n) / (1 - c).
//
// Both shares are areas, so equal areas of the square are equal areas of the sphere. The square
// has side 2 and area 4 against the face's 4π/6 steradians: a factor of 6/π. That is why the
// coordinates here are normalized to [-1, 1] rather than left in units of the radius.
//
// Written as above, both formulas subtract nearly equal numbers. With w = √(2s² + t²) and
// L = √(n² + s² + t²) they are, exactly,
//
//   u = √( w (w + s) / (L (L + n)) )
//   v = u (12/π) atan( t (s² + t²) / ((w + s)(s w + t²)) )
//
// which subtract nothing, need one arctangent, do not require a unit vector, and give u = 1
// exactly, to the last bit, when s and n are the same double.
//
// The inverse solves the azimuth in closed form: with β = (π/12)(v/u),
//   tanθ = sinβ / (cosβ - 1/√2).
import {canonicalZero} from '../math/canonical.ts';
import {atan, cos, sin} from '../math/trig.ts';
import type {Vec3} from './geometry.ts';

/** The number of cube faces. Faces are numbered 0 to 5 in the order of `FACE_FRAMES`. */
export const FACE_COUNT = 6;

/** A point on a face: `u` and `v` in [-1, 1], with (0, 0) at the face centre. */
export type FacePoint = {readonly face: number; readonly u: number; readonly v: number};

/** A face's axes, as unit vectors of the planet-fixed frame. */
export type FaceFrame = {
  /** The outward axis, through the face centre. */
  readonly normal: Vec3;
  /** The direction u increases in. */
  readonly u: Vec3;
  /** The direction v increases in. */
  readonly v: Vec3;
};

const POS_X: Vec3 = {x: 1, y: 0, z: 0};
const NEG_X: Vec3 = {x: -1, y: 0, z: 0};
const POS_Y: Vec3 = {x: 0, y: 1, z: 0};
const NEG_Y: Vec3 = {x: 0, y: -1, z: 0};
const POS_Z: Vec3 = {x: 0, y: 0, z: 1};
const NEG_Z: Vec3 = {x: 0, y: 0, z: -1};

/**
 * The six faces.
 *
 * Every frame is right-handed (u × v = normal), so seen from outside all six have the same
 * orientation, and crossing an edge rotates the axes but never mirrors them. On faces 0 to 3 u is
 * geographic east and v is north; faces 4 and 5 hold the poles.
 */
export const FACE_FRAMES: readonly FaceFrame[] = [
  {normal: POS_X, u: POS_Y, v: POS_Z},
  {normal: POS_Y, u: NEG_X, v: POS_Z},
  {normal: NEG_X, u: NEG_Y, v: POS_Z},
  {normal: NEG_Y, u: POS_X, v: POS_Z},
  {normal: POS_Z, u: POS_Y, v: NEG_X},
  {normal: NEG_Z, u: POS_Y, v: POS_X},
];

const AZIMUTH_SCALE = 12 / Math.PI;
const AZIMUTH_STEP = Math.PI / 12;

/** Squared lengths outside this range lose precision or overflow, so such a vector is refused. */
const MIN_SQUARED_LENGTH = 1e-200;
const MAX_SQUARED_LENGTH = 1e200;

/** Below this share of the vector's length, an offset from the face centre is the centre. */
const CENTRE_LIMIT = 1e-150;

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/**
 * The frame of a face.
 *
 * @throws {RangeError} when the face is not 0 to 5.
 */
export function faceFrame(face: number): FaceFrame {
  const frame = FACE_FRAMES[face];
  if (frame === undefined) throw new RangeError(`a face is an integer in [0, 5], got ${face}`);
  return frame;
}

/** Refuses a vector that names no direction. */
function assertDirection(direction: Vec3): void {
  const squared = dot(direction, direction);
  if (!(squared > MIN_SQUARED_LENGTH && squared < MAX_SQUARED_LENGTH)) {
    throw new RangeError('a direction must be finite and must not be the zero vector');
  }
}

/** `u` along the dominant in-face axis: `s` ≥ |t|, `s` > 0, `n` > 0. */
function dominantCoordinate(n: number, s: number, t: number): number {
  // The two sums are written alike on purpose: when s and n are the same double, w and length are
  // too, and the quotient is exactly 1.
  const w = Math.sqrt(s * s + s * s + t * t);
  const size = Math.sqrt(n * n + s * s + t * t);
  return Math.sqrt((w * (w + s)) / (size * (size + n)));
}

/** v/u in [-1, 1], for `s` ≥ |t|, `s` > 0. */
function azimuthShare(s: number, t: number): number {
  const w = Math.sqrt(s * s + s * s + t * t);
  const share = AZIMUTH_SCALE * atan((t * (s * s + t * t)) / ((w + s) * (s * w + t * t)));
  // On the diagonal the share is exactly 1; the arctangent may round just past it.
  return share > 1 ? 1 : share < -1 ? -1 : share;
}

/**
 * Projects a direction onto one named face.
 *
 * Meant for a direction on that face or just past its edge, where the coordinates run on smoothly
 * past ±1; that is what lets a caller compare the two sides of an edge. Which cell owns the
 * direction is never decided here: see `cellAt` in quadtree.ts.
 *
 * @throws {RangeError} when the direction is not in the open hemisphere around the face, or is
 * zero or not finite.
 */
export function projectToFace(direction: Vec3, face: number): FacePoint {
  assertDirection(direction);
  const frame = faceFrame(face);
  const n = dot(direction, frame.normal);
  if (!(n > 0)) throw new RangeError(`the direction is not in the hemisphere of face ${face}`);
  const a = dot(direction, frame.u);
  const b = dot(direction, frame.v);
  const absA = Math.abs(a);
  const absB = Math.abs(b);
  if (absA <= CENTRE_LIMIT * n && absB <= CENTRE_LIMIT * n) return {face, u: 0, v: 0};
  if (absA >= absB) {
    const size = dominantCoordinate(n, absA, absB);
    return {face, u: a < 0 ? -size : size, v: canonicalZero(size * azimuthShare(absA, b))};
  }
  const size = dominantCoordinate(n, absB, absA);
  return {face, u: canonicalZero(size * azimuthShare(absB, a)), v: b < 0 ? -size : size};
}

/**
 * The face a direction points at: the one with the largest component along its outward axis. On an
 * exact tie, the lowest-numbered of the tied faces.
 *
 * @throws {RangeError} for a zero or non-finite vector.
 */
export function faceOf(direction: Vec3): number {
  assertDirection(direction);
  let best = 0;
  let largest = -Infinity;
  for (let face = 0; face < FACE_COUNT; face++) {
    const component = dot(direction, FACE_FRAMES[face]!.normal);
    if (component > largest) {
      largest = component;
      best = face;
    }
  }
  return best;
}

/**
 * The forward projection: the face a direction points at and its coordinates there, in [-1, 1].
 *
 * The length of the vector does not matter, so a position works as well as a unit direction.
 *
 * @throws {RangeError} for a zero or non-finite vector.
 */
export function qscForward(direction: Vec3): FacePoint {
  return projectToFace(direction, faceOf(direction));
}

/**
 * The inverse projection: the unit direction of a point on a face.
 *
 * On a face edge (u or v exactly ±1) the result depends only on the position along the edge and is
 * built with two components of equal size, so the two faces that share the edge return the same
 * bits, and at a cube corner all three do. Interior points of two faces never coincide, so this is
 * the only place where that matters.
 *
 * @throws {RangeError} when the face is not 0 to 5, or a coordinate is outside [-1, 1] or NaN.
 */
export function qscInverse(point: FacePoint): Vec3 {
  const {face, u, v} = point;
  const frame = faceFrame(face);
  const absU = Math.abs(u);
  const absV = Math.abs(v);
  if (!(absU <= 1 && absV <= 1)) throw new RangeError(`face coordinates must be in [-1, 1], got (${u}, ${v})`);

  const uDominant = absU >= absV;
  const size = uDominant ? absU : absV;
  let n = 1;
  let s = 0;
  let t = 0;
  if (size > 0) {
    const share = (uDominant ? absV : absU) / size;
    const beta = AZIMUTH_STEP * share;
    const ratio = sin(beta) / (cos(beta) - Math.SQRT1_2);
    // tanθ is exactly 1 on the diagonal, and never above it.
    const tangent = share === 1 || ratio > 1 ? 1 : ratio;
    const w = Math.sqrt(2 + tangent * tangent);
    if (size === 1) {
      n = 1 / w;
      s = n;
    } else {
      // drop = 1 - n, kept as its own number so that a point near the face centre loses nothing.
      const drop = (size * size * (1 + tangent * tangent)) / (w * (w + 1));
      n = 1 - drop;
      s = size * Math.sqrt((2 - drop) / (w * (w + 1)));
    }
    t = s * tangent;
  }
  const a = (uDominant ? s : t) * (u < 0 ? -1 : 1);
  const b = (uDominant ? t : s) * (v < 0 ? -1 : 1);
  return {
    x: canonicalZero(frame.normal.x * n + frame.u.x * a + frame.v.x * b),
    y: canonicalZero(frame.normal.y * n + frame.u.y * a + frame.v.y * b),
    z: canonicalZero(frame.normal.z * n + frame.u.z * a + frame.v.z * b),
  };
}
