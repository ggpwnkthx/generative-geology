// SHA-256, written out so the core depends on no platform digest.
//
// The content hash of a product is SHA-256 of its canonical bytes, taken before any compression
// (BUILD_PLAN.md, "Service protocol"). `crypto` is a platform global, and tests/contracts/
// core-platform.test.ts fails on any file under src/core that names one: a digest that came from
// the host would tie a planet's hashes to that host's implementation. Everything here is integer
// arithmetic, which is exactly specified, so the same bytes hash the same way on every runtime —
// which is what the cross-runtime harness checks.

/** The first 32 bits of the fractional parts of the cube roots of the first 64 primes. */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The first 32 bits of the fractional parts of the square roots of the first 8 primes. */
const INITIAL = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

/** Bytes per compression block. */
const BLOCK = 64;

/** A 32-bit rotate to the right. */
function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

/**
 * The SHA-256 digest of a byte string, as 32 bytes.
 *
 * The input is read, never retained: the caller's array is not copied and not modified.
 */
export function sha256(message: Uint8Array): Uint8Array {
  if (!(message instanceof Uint8Array)) {
    throw new TypeError('sha256 expects a Uint8Array');
  }

  // Padding: 0x80, zeros, then the message length in bits as 64 big-endian bits.
  const padded = new Uint8Array(((message.length + 9 + BLOCK - 1) >> 6) << 6);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = message.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 4294967296), false);
  view.setUint32(padded.length - 4, bits >>> 0, false);

  const state = Uint32Array.from(INITIAL);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += BLOCK) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const previous = w[i - 15]!;
      const recent = w[i - 2]!;
      const s0 = rotr(previous, 7) ^ rotr(previous, 18) ^ (previous >>> 3);
      const s1 = rotr(recent, 17) ^ rotr(recent, 19) ^ (recent >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = state[0]!;
    let b = state[1]!;
    let c = state[2]!;
    let d = state[3]!;
    let e = state[4]!;
    let f = state[5]!;
    let g = state[6]!;
    let h = state[7]!;

    for (let i = 0; i < 64; i++) {
      const big1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const choose = (e & f) ^ (~e & g);
      const t1 = (h + big1 + choose + K[i]! + w[i]!) >>> 0;
      const big0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (big0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    state[0] = (state[0]! + a) >>> 0;
    state[1] = (state[1]! + b) >>> 0;
    state[2] = (state[2]! + c) >>> 0;
    state[3] = (state[3]! + d) >>> 0;
    state[4] = (state[4]! + e) >>> 0;
    state[5] = (state[5]! + f) >>> 0;
    state[6] = (state[6]! + g) >>> 0;
    state[7] = (state[7]! + h) >>> 0;
  }

  const digest = new Uint8Array(32);
  const out = new DataView(digest.buffer);
  for (let i = 0; i < 8; i++) out.setUint32(i * 4, state[i]!, false);
  return digest;
}

/** The SHA-256 digest of a byte string, as 64 lowercase hexadecimal digits. */
export function sha256Hex(message: Uint8Array): string {
  let text = '';
  for (const byte of sha256(message)) text += byte.toString(16).padStart(2, '0');
  return text;
}

/**
 * The content hash of a product: SHA-256 of its canonical bytes, before any compression.
 *
 * This is the name the protocol uses. It takes bytes rather than a product so that the caller can
 * hash exactly what went over the wire, and so a client can check a product it received without
 * decoding it first.
 */
export function contentHash(canonicalBytes: Uint8Array): string {
  return sha256Hex(canonicalBytes);
}
