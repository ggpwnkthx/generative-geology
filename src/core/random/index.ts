// Indexed randomness: a pure function of what a value belongs to, never of when it was asked for.
//
// A shared PRNG is the classic way for a planet to depend on scheduling: two workers that
// interleave differently draw different numbers from the same stream, and a patch generated with
// warm caches differs from the same patch generated cold. Here every random value is a hash of
// (seed, generatorVersion, feature kind, stable owner ID, local index), so a value can be computed
// in any order, on any worker, in any process, and comes out the same.
import {hashBytes, type Hash128} from './hash.ts';

/** 2^32, the range of one hashed word. */
const TWO_32 = 4294967296;

/** 2^53, the largest integer a double holds exactly. */
const TWO_53 = 9007199254740992;

/** Rejection sampling gives up after this many attempts; the chance of reaching it is below 2^-64. */
const MAX_ATTEMPTS = 64;

/**
 * Everything a random value depends on.
 *
 * `featureKind` is a stable numeric code: a code is assigned once per feature and never reused
 * for another, so a new feature cannot inherit an old feature's values. `ownerId` is the stable ID
 * of whatever owns the value — a patch, a brick, a formation cell — as a non-negative integer; its
 * encoding is decided by the partition work in sprint 04, and nothing here depends on that choice.
 * `index` is the value's position inside that owner.
 */
export type RandomKey = {
  readonly seed: Uint8Array;
  readonly generatorVersion: string;
  readonly featureKind: number;
  readonly ownerId: bigint;
  readonly index: number;
};

/**
 * Encodes text as UTF-8 without a platform API.
 *
 * An unpaired surrogate is encoded as its own three bytes rather than rejected: the function has
 * to be total, because a version string arrives from outside the core, and a fixed rule keeps the
 * hash a function of the string's code units.
 */
function utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let point = text.charCodeAt(i);
    if (point >= 0xd800 && point <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        point = 0x10000 + ((point - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (point < 0x80) {
      bytes.push(point);
    } else if (point < 0x800) {
      bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
    } else if (point < 0x10000) {
      bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
    } else {
      bytes.push(
        0xf0 | (point >> 18),
        0x80 | ((point >> 12) & 0x3f),
        0x80 | ((point >> 6) & 0x3f),
        0x80 | (point & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * The bytes a key hashes to.
 *
 * Every field is length-prefixed or fixed-width, so no two different keys can serialize to the
 * same bytes — a seed that ends where a version string begins would otherwise be a silent
 * collision between two planets' randomness.
 */
function keyBytes(key: RandomKey, attempt: number): Uint8Array {
  if (!(key.seed instanceof Uint8Array)) throw new Error('random: seed must be a Uint8Array');
  if (!Number.isInteger(key.featureKind) || key.featureKind < 0 || key.featureKind >= TWO_32) {
    throw new Error(`random: featureKind must be an integer in [0, 2^32), got ${key.featureKind}`);
  }
  if (key.ownerId < 0n || key.ownerId >= 1n << 128n) {
    throw new Error(`random: ownerId must be in [0, 2^128), got ${key.ownerId}`);
  }
  if (!Number.isInteger(key.index) || key.index < 0 || key.index >= TWO_53) {
    throw new Error(`random: index must be an integer in [0, 2^53), got ${key.index}`);
  }
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= TWO_32) {
    throw new Error(`random: attempt must be an integer in [0, 2^32), got ${attempt}`);
  }

  const version = utf8Bytes(key.generatorVersion);
  const owner = key.ownerId;
  const bytes = new Uint8Array(4 + key.seed.length + 4 + version.length + 4 + 16 + 4 + 4 + 4);
  let at = 0;
  const put32 = (value: number): void => {
    bytes[at++] = value & 0xff;
    bytes[at++] = (value >>> 8) & 0xff;
    bytes[at++] = (value >>> 16) & 0xff;
    bytes[at++] = (value >>> 24) & 0xff;
  };
  put32(key.seed.length);
  bytes.set(key.seed, at);
  at += key.seed.length;
  put32(version.length);
  bytes.set(version, at);
  at += version.length;
  put32(key.featureKind);
  // The owner ID as four 32-bit words, least significant first, so its width never depends on
  // how the caller built it.
  put32(Number(owner & 0xffffffffn));
  put32(Number((owner >> 32n) & 0xffffffffn));
  put32(Number((owner >> 64n) & 0xffffffffn));
  put32(Number((owner >> 96n) & 0xffffffffn));
  put32(key.index >>> 0);
  put32(Math.floor(key.index / TWO_32));
  put32(attempt);
  return bytes;
}

/**
 * The 128 bits a key hashes to.
 *
 * `attempt` separates the draws of a rejection loop from one another; every other caller leaves
 * it at zero. Nothing here is stateful: the same key and attempt always give the same words.
 */
export function randomWords(key: RandomKey, attempt = 0): Hash128 {
  return hashBytes(keyBytes(key, attempt));
}

/**
 * A value in [0, 1) with 53 random bits.
 *
 * The two words are combined into one integer below 2^53 and divided by 2^53, so the value is a
 * multiple of 2^-53 and never reaches 1.
 */
export function randomUnit(key: RandomKey): number {
  const words = randomWords(key);
  const high = words[0]! >>> 5;
  const low = words[1]! >>> 6;
  return (high * 67108864 + low) / TWO_53;
}

/**
 * An integer in [0, bound), uniform over that range.
 *
 * A plain remainder would favour the low values whenever `bound` does not divide 2^32, so values
 * in the incomplete final block are rejected and the next attempt is drawn. The attempt number is
 * part of the hash, which keeps the loop a pure function of the key.
 */
export function randomInt(key: RandomKey, bound: number): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > TWO_32) {
    throw new Error(`random: bound must be an integer in [1, 2^32], got ${bound}`);
  }
  const limit = TWO_32 - (TWO_32 % bound);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const word = randomWords(key, attempt)[0]! >>> 0;
    if (word < limit) return word % bound;
  }
  throw new Error('random: rejection sampling did not finish');
}
