// Gradient noise on a 3D lattice.
//
// Noise is always sampled at a planet-fixed 3D position, never at face coordinates, so it has no
// seam or stretch at a cube-face edge or diagonal. Each octave is one evaluation; callers add
// octaves themselves, because the level of a patch decides which ones it may use.
import type {Hash128} from '../random/hash.ts';
import {latticeHash} from '../random/lattice.ts';

/**
 * No gradient of `gradientNoise`, per lattice cell, is longer than this.
 *
 * The value is an interpolation of eight products g·d with |g| = √2 and |d| ≤ √3. Its gradient is
 * the interpolated g, at most √2, plus for each axis the fade's slope, at most 15/8, times the
 * difference of two such products, at most 2√6: √2 + √3 · (15/8) · 2√6 < 17.4.
 */
export const NOISE_LIPSCHITZ = 17.4;

/** One corner's gradient, chosen from the twelve edge directions of a cube, times the offset. */
function corner(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const a = h < 8 ? x : y;
  const b = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? a : -a) + ((h & 2) === 0 ? b : -b);
}

/** The quintic fade: its first and second derivatives are zero at both ends. */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Noise in [-1, 1] with features about one unit across; twice continuously differentiable.
 *
 * The coordinates must stay within the signed 32-bit range.
 */
export function gradientNoise(key: Hash128, x: number, y: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const fx = x - i;
  const fy = y - j;
  const fz = z - k;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  const n000 = corner(latticeHash(key, i, j, k), fx, fy, fz);
  const n100 = corner(latticeHash(key, i + 1, j, k), fx - 1, fy, fz);
  const n010 = corner(latticeHash(key, i, j + 1, k), fx, fy - 1, fz);
  const n110 = corner(latticeHash(key, i + 1, j + 1, k), fx - 1, fy - 1, fz);
  const n001 = corner(latticeHash(key, i, j, k + 1), fx, fy, fz - 1);
  const n101 = corner(latticeHash(key, i + 1, j, k + 1), fx - 1, fy, fz - 1);
  const n011 = corner(latticeHash(key, i, j + 1, k + 1), fx, fy - 1, fz - 1);
  const n111 = corner(latticeHash(key, i + 1, j + 1, k + 1), fx - 1, fy - 1, fz - 1);
  const y0 = n000 + u * (n100 - n000) + v * (n010 + u * (n110 - n010) - n000 - u * (n100 - n000));
  const y1 = n001 + u * (n101 - n001) + v * (n011 + u * (n111 - n011) - n001 - u * (n101 - n001));
  const value = y0 + w * (y1 - y0);
  // Interpolated edge gradients can pass 1 by a few per cent, extremely rarely.
  return value > 1 ? 1 : value < -1 ? -1 : value;
}

/** 0 below 0, 1 above 1, and a cubic with flat ends between. */
export function smoothstep(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}
