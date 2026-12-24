// The startup self-test.
//
// Before a runtime generates anything it hashes a short set of kernel vectors and probes byte
// order (BUILD_PLAN.md, "Startup self-test"). A runtime that fails may still display service
// data, but it must not generate: a planet produced by an engine whose arithmetic disagrees with
// the golden hashes would be a different planet, and nothing downstream could tell.
//
// The hash covers the arguments as well as the results, so a vector set that changed is a
// different test rather than a silently different expectation. NaN results are written as one
// fixed bit pattern, because NaN payloads differ between engines and are outside the hashed
// contract anyway — the canonical encoder rejects NaN, so only the fact that a result is NaN
// belongs in the hash.
import {KERNEL_VECTORS, evaluateVector, type KernelVector} from './math/vectors.ts';
import {hashBytes, hashHex} from './random/hash.ts';

/** The canonical NaN bit pattern written in place of any NaN result. */
const CANONICAL_NAN_HIGH = 0x7ff80000;
const CANONICAL_NAN_LOW = 0x00000000;

/** 8 bytes per argument or result, plus 4 bytes naming the function and the vector's position. */
const BYTES_PER_VALUE = 8;

/**
 * The hash the kernel must produce on every tested runtime.
 *
 * This is a golden hash: it changes when, and only when, core output changes on purpose, and a
 * change is recorded with its reason in the commit that makes it. Every runtime that generates
 * must reproduce it exactly.
 */
export const SELFTEST_HASH = 'd7b794613e43fa68f536ab51de52e74a';

export type SelfTestResult = {ok: true} | {ok: false; reason: string};

/**
 * True when the host stores typed-array bytes least significant first.
 *
 * Hashed byte views are little-endian by construction elsewhere in the project, and a big-endian
 * host would silently reorder them.
 */
export function isLittleEndian(): boolean {
  const probe = new Uint16Array(1);
  probe[0] = 1;
  return new Uint8Array(probe.buffer)[0] === 1;
}

/** The bytes of one vector: its position in the set, its arguments and its result. */
function appendVector(view: DataView, at: number, position: number, vector: KernelVector): number {
  view.setUint32(at, position, true);
  at += 4;
  for (let i = 0; i < 3; i++) {
    const argument = vector.args[i];
    view.setFloat64(at, argument === undefined ? 0 : argument, true);
    at += BYTES_PER_VALUE;
  }
  const result = evaluateVector(vector);
  if (result !== result) {
    view.setUint32(at, CANONICAL_NAN_LOW, true);
    view.setUint32(at + 4, CANONICAL_NAN_HIGH, true);
  } else {
    view.setFloat64(at, result, true);
  }
  return at + BYTES_PER_VALUE;
}

/** The byte image the self-test hashes: every short vector, in order. */
export function selfTestBytes(): Uint8Array {
  const perVector = 4 + 3 * BYTES_PER_VALUE + BYTES_PER_VALUE;
  const bytes = new Uint8Array(KERNEL_VECTORS.length * perVector);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (let position = 0; position < KERNEL_VECTORS.length; position++) {
    at = appendVector(view, at, position, KERNEL_VECTORS[position]!);
  }
  return bytes;
}

/** The hash of the short vector set on this runtime. */
export function selfTestHash(): string {
  return hashHex(hashBytes(selfTestBytes()));
}

export type SelfTestOptions = {
  /** The hash to compare against; the golden `SELFTEST_HASH` by default. */
  readonly expectedHash?: string;
  /** The byte-order answer to use; the host's by default. */
  readonly littleEndian?: boolean;
};

/**
 * Runs the self-test.
 *
 * The options exist so a test can prove that a wrong hash and a big-endian host both fail; no
 * generation path passes them.
 */
export function selfTest(options: SelfTestOptions = {}): SelfTestResult {
  const littleEndian = options.littleEndian ?? isLittleEndian();
  if (!littleEndian) {
    return {ok: false, reason: 'host is not little-endian; hashed byte views would be reordered'};
  }
  const expected = options.expectedHash ?? SELFTEST_HASH;
  const actual = selfTestHash();
  if (actual !== expected) {
    return {ok: false, reason: `kernel vector hash ${actual} does not match the golden hash ${expected}`};
  }
  return {ok: true};
}
