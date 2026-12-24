// The rows the cross-runtime harness reports: what the core produced, hashed, with no platform API
// anywhere in the path.
//
// This module is imported by the Bun and Node legs through harness.ts and by the browser leg
// through browser-entry.ts, so it may not touch `process`, `node:crypto` or anything else a
// browser lacks. The hash is the pure SHA-256 in sha256.ts.
//
// Every row must agree on every leg. A row nobody has classified cannot appear here: compare.ts
// keeps the list of rows it expects and fails on anything else.
import {DEV_SEED, normalizeSeed, selfTestHash} from '../../src/core/index.ts';
import {VECTORS, evaluateVector} from '../numerics/vectors.ts';
import {sha256Hex} from './sha256.ts';

/** The rows, in the order they are reported. */
export const ROW_NAMES = ['seed-normalize', 'kernel-vectors', 'selftest'] as const;

export type RowName = (typeof ROW_NAMES)[number];

/**
 * Seed texts covering the cases normalization has to get right: precomposed and decomposed forms,
 * Hangul jamo, a singleton decomposition, scripts written right to left, combining marks, and
 * characters outside the basic multilingual plane. None contains an unpaired surrogate; those are
 * rejected, which tests/determinism/seed.test.ts checks.
 */
export const HARNESS_SEEDS: readonly string[] = [
  DEV_SEED,
  'plain-ascii-seed',
  'caf\u00e9',
  'cafe\u0301',
  '\u212bngstr\u00f6m',
  '\u1112\u1161\u11ab\u1100\u1173\u11af',
  'Ω≈ç√∫˜µ≤≥÷',
  'Привет, мир',
  'مرحبا بالعالم',
  'नमस्ते दुनिया',
  'สวัสดีชาวโลก',
  '日本語のシード',
  '\u{2000e}\u{20001}\u{2000b}',
  '👩‍👩‍👧‍👦 🏳️‍🌈',
  'a\u0308\u0301o\u0302u\u0327',
  'x'.repeat(1_000),
];

/** The canonical NaN bit pattern written in place of a NaN result. */
const CANONICAL_NAN_HIGH = 0x7ff80000;

/**
 * The hash of the normalized seeds, each one length-prefixed so two seeds cannot run together.
 *
 * The layout — length, bytes, length, bytes — is the one the harness has used since sprint 01, so
 * this row's hash is unchanged by the move from `node:crypto` to the pure SHA-256.
 */
function seedRow(): string {
  const encoded = HARNESS_SEEDS.map(seed => normalizeSeed(seed));
  const total = encoded.reduce((sum, bytes) => sum + 4 + bytes.length, 0);
  const message = new Uint8Array(total);
  const view = new DataView(message.buffer);
  let at = 0;
  for (const bytes of encoded) {
    view.setUint32(at, bytes.length, true);
    at += 4;
    message.set(bytes, at);
    at += bytes.length;
  }
  return sha256Hex(message);
}

/** The hash of every kernel vector: its position, its arguments and its result. */
function kernelRow(): string {
  const perVector = 4 + 4 * 8;
  const message = new Uint8Array(VECTORS.length * perVector);
  const view = new DataView(message.buffer);
  let at = 0;
  for (let position = 0; position < VECTORS.length; position++) {
    const vector = VECTORS[position]!;
    view.setUint32(at, position, true);
    at += 4;
    for (let i = 0; i < 3; i++) {
      const argument = vector.args[i];
      view.setFloat64(at, argument === undefined ? 0 : argument, true);
      at += 8;
    }
    const result = evaluateVector(vector);
    if (result !== result) {
      view.setUint32(at, 0, true);
      view.setUint32(at + 4, CANONICAL_NAN_HIGH, true);
    } else {
      view.setFloat64(at, result, true);
    }
    at += 8;
  }
  return sha256Hex(message);
}

/** Every row this harness reports, keyed by name. */
export function harnessRows(): Record<RowName, string> {
  return {
    'seed-normalize': seedRow(),
    'kernel-vectors': kernelRow(),
    // The startup self-test's own hash, reported as a row so a runtime whose kernel disagrees
    // shows up here as well as in the self-test.
    selftest: selfTestHash(),
  };
}
