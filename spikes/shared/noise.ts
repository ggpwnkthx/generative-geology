// NON-SHIPPING SPIKE CODE (sprint 05). Band-limited 3D gradient noise.
//
// The core has indexed randomness but no lattice noise yet. `randomWords` seeds each octave once;
// inside an octave a lattice corner is mixed with integer arithmetic only, because calling
// `randomUnit` per corner costs hundreds of nanoseconds (measured in refine-timing/main.ts).
import {randomWords} from '../../src/core/random/index.ts';

const SEED = new Uint8Array([0x73, 0x70, 0x69, 0x6b, 0x65]);

/** One 32-bit seed for a named use; `kind` keeps the uses apart. */
export function spikeSeed(kind: number, owner: number, index: number): number {
  return randomWords({seed: SEED, generatorVersion: 'spike', featureKind: kind, ownerId: BigInt(owner), index})[0];
}

function corner(seed: number, ix: number, iy: number, iz: number, dx: number, dy: number, dz: number): number {
  let h = seed ^ Math.imul(ix, 0x9e3779b1) ^ Math.imul(iy, 0x85ebca77) ^ Math.imul(iz, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  // The twelve edge directions of a cube, with four repeated, as in Perlin's improved noise.
  const g = h & 15;
  const u = g < 8 ? dx : dy;
  const v = g < 4 ? dy : g === 12 || g === 14 ? dx : dz;
  return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v);
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** One octave of gradient noise, in about [-1, 1]. */
export function noise3(seed: number, x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const dx = x - ix;
  const dy = y - iy;
  const dz = z - iz;
  const u = fade(dx);
  const v = fade(dy);
  const w = fade(dz);
  const a00 = corner(seed, ix, iy, iz, dx, dy, dz);
  const a10 = corner(seed, ix + 1, iy, iz, dx - 1, dy, dz);
  const a01 = corner(seed, ix, iy + 1, iz, dx, dy - 1, dz);
  const a11 = corner(seed, ix + 1, iy + 1, iz, dx - 1, dy - 1, dz);
  const b00 = corner(seed, ix, iy, iz + 1, dx, dy, dz - 1);
  const b10 = corner(seed, ix + 1, iy, iz + 1, dx - 1, dy, dz - 1);
  const b01 = corner(seed, ix, iy + 1, iz + 1, dx, dy - 1, dz - 1);
  const b11 = corner(seed, ix + 1, iy + 1, iz + 1, dx - 1, dy - 1, dz - 1);
  const a0 = a00 + (a10 - a00) * u;
  const a1 = a01 + (a11 - a01) * u;
  const b0 = b00 + (b10 - b00) * u;
  const b1 = b01 + (b11 - b01) * u;
  const a = a0 + (a1 - a0) * v;
  const b = b0 + (b1 - b0) * v;
  return a + (b - a) * w;
}

/** A sum of octaves, each at twice the frequency and `gain` times the amplitude of the last. */
export function fbm3(seeds: Int32Array, x: number, y: number, z: number, frequency: number, gain: number): number {
  let sum = 0;
  let amplitude = 1;
  let f = frequency;
  for (let i = 0; i < seeds.length; i++) {
    sum += amplitude * noise3(seeds[i]!, x * f, y * f, z * f);
    amplitude *= gain;
    f *= 2;
  }
  return sum;
}

export function octaveSeeds(kind: number, count: number): Int32Array {
  const seeds = new Int32Array(count);
  for (let i = 0; i < count; i++) seeds[i] = spikeSeed(kind, 0, i);
  return seeds;
}
