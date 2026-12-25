// A fast hash of integer lattice points, for noise.
//
// `randomWords` hashes a whole key — seed, version, feature kind, owner, index — for every value.
// That is the right tool for a feature's parameters and far too slow for noise, which needs eight
// values for each octave of each sample. Here the full key is hashed once per octave, and the
// corners are then mixed into those words with integer multiplications. The result is still a pure
// function of (seed, generatorVersion, feature kind, octave, corner) and nothing else.
import type {Hash128} from './hash.ts';
import {randomWords} from './index.ts';

/** What one octave of a lattice belongs to. `featureKind` is a code as in `RandomKey`. */
export type LatticeContext = {
  readonly seed: Uint8Array;
  readonly generatorVersion: string;
  readonly featureKind: number;
  /** Which octave, or which component of a vector field, inside the feature. */
  readonly octave: number;
};

/** The words of one octave. Compute them once and keep them for every corner. */
export function latticeKey(context: LatticeContext): Hash128 {
  const {seed, generatorVersion, featureKind, octave} = context;
  return randomWords({seed, generatorVersion, featureKind, ownerId: 0n, index: octave});
}

/**
 * 32 random bits, as a signed integer, for one lattice point.
 *
 * The coordinates are integers in the signed 32-bit range. They are absorbed one after another,
 * with a shift and a multiplication between them, so that swapping two coordinates or stepping
 * along an axis changes about half of the bits.
 */
export function latticeHash(key: Hash128, i: number, j: number, k: number): number {
  let h = key[0] ^ Math.imul(i, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) ^ key[1];
  h ^= Math.imul(j, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f) ^ key[2];
  h ^= Math.imul(k, 0x165667b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) ^ key[3];
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return h ^ (h >>> 16);
}
