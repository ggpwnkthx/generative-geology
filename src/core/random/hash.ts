// A pure 128-bit hash, built from integer arithmetic only.
//
// The core may not use a platform hash: `crypto` is a platform global, and a digest that came
// from the host would tie a planet's bytes to that host's implementation. Indexed randomness and
// the startup self-test both need a hash that is the same function everywhere, so it is written
// out here — MurmurHash3's 32-bit finalizer over four independent lanes, which gives 128 bits and
// needs nothing but `Math.imul`, shifts and xors.

/** Four 32-bit words, as signed integers, in a fixed order. */
export type Hash128 = readonly [number, number, number, number];

/** The finalizer of MurmurHash3: every input bit reaches every output bit. */
function finalize(value: number): number {
  let h = value;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) | 0;
}

/** One lane of MurmurHash3's 32-bit hash over a byte string. */
function murmur32(bytes: Uint8Array, seed: number): number {
  let h = seed | 0;
  const length = bytes.length;
  let i = 0;
  for (; i + 4 <= length; i += 4) {
    let k = bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24);
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  // The tail, one to three bytes, written out rather than switched on: a switch that falls
  // through is not erasable syntax, and the project keeps every file erasable.
  let tail = 0;
  if (length - i === 3) tail ^= bytes[i + 2]! << 16;
  if (length - i >= 2) tail ^= bytes[i + 1]! << 8;
  if (length - i >= 1) {
    tail ^= bytes[i]!;
    tail = Math.imul(tail, 0xcc9e2d51);
    tail = (tail << 15) | (tail >>> 17);
    tail = Math.imul(tail, 0x1b873593);
    h ^= tail;
  }
  h ^= length;
  return finalize(h);
}

/** Hashes a byte string to 128 bits. The result depends on the bytes and their length only. */
export function hashBytes(bytes: Uint8Array): Hash128 {
  return [murmur32(bytes, 0x9e3779b9), murmur32(bytes, 0x85ebca6b), murmur32(bytes, 0xc2b2ae35), murmur32(bytes, 0x27d4eb2f)];
}

/** The 32 lowercase hexadecimal digits of a 128-bit hash. */
export function hashHex(hash: Hash128): string {
  let text = '';
  for (let i = 0; i < hash.length; i++) {
    text += (hash[i]! >>> 0).toString(16).padStart(8, '0');
  }
  return text;
}
