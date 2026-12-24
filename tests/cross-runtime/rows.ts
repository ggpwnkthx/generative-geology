// The rows the cross-runtime harness reports: what the core produced, hashed, with no platform API
// anywhere in the path.
//
// This module is imported by the Bun and Node legs through harness.ts and by the browser leg
// through browser-entry.ts, so it may not touch `process`, `node:crypto` or anything else a
// browser lacks. The hash is the core's own SHA-256, through sha256.ts.
//
// Every row must agree on every leg. A row nobody has classified cannot appear here: compare.ts
// keeps the list of rows it expects and fails on anything else.
import {
  DEV_SEED,
  PROFILE_NAMES,
  describePlanet,
  encodeProduct,
  encodeUtf8,
  hashProduct,
  normalizeSeed,
  planetId,
  selfTestHash,
  type BrickProduct,
  type Channel,
  type PatchProduct,
  type Product,
} from '../../src/core/index.ts';
import {VECTORS, evaluateVector} from '../numerics/vectors.ts';
import {sha256Hex} from './sha256.ts';

/** The rows, in the order they are reported. */
export const ROW_NAMES = ['seed-normalize', 'kernel-vectors', 'selftest', 'encoding-vectors'] as const;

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

/** Length-prefixes parts into one message, so no two parts can run together. */
function message(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + 4 + part.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const part of parts) {
    view.setUint32(at, part.length, true);
    at += 4;
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

/**
 * The hash of the normalized seeds, each one length-prefixed so two seeds cannot run together.
 *
 * The layout — length, bytes, length, bytes — is the one the harness has used since sprint 01, so
 * this row's hash is unchanged by the move from `node:crypto` to the pure SHA-256.
 */
function seedRow(): string {
  return sha256Hex(message(HARNESS_SEEDS.map(seed => normalizeSeed(seed))));
}

/** The hash of every kernel vector: its position, its arguments and its result. */
function kernelRow(): string {
  const perVector = 4 + 4 * 8;
  const bytes = new Uint8Array(VECTORS.length * perVector);
  const view = new DataView(bytes.buffer);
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
  return sha256Hex(bytes);
}

/** Values that stress the encoder: +0, a denormal, both infinities and ordinary magnitudes. */
function sampleValues(count: number, salt: number): Float64Array {
  const values = new Float64Array(count);
  for (let index = 0; index < count; index++) {
    const selector = (index + salt) % 6;
    if (selector === 0) values[index] = 0;
    else if (selector === 1) values[index] = Number.MIN_VALUE;
    else if (selector === 2) values[index] = Infinity;
    else if (selector === 3) values[index] = -Infinity;
    else values[index] = (index - salt) * 0.125;
  }
  return values;
}

function materialValues(count: number, salt: number): Uint8Array {
  return Uint8Array.from({length: count}, (_unused, index) => (index * 7 + salt) % 251);
}

function patchFixture(
  id: PatchProduct['id'],
  channels: readonly Channel[],
  quads: number,
  salt: number,
): PatchProduct {
  const samples = (quads + 1) * (quads + 1);
  return {
    type: 'patch',
    id,
    channels,
    quads,
    height: channels.includes('height') ? sampleValues(samples, salt) : null,
    material: channels.includes('material') ? materialValues(samples, salt) : null,
  };
}

function brickFixture(
  id: BrickProduct['id'],
  channels: readonly Channel[],
  edge: number,
  salt: number,
): BrickProduct {
  const voxels = edge * edge * edge;
  return {
    type: 'brick',
    id,
    channels,
    edge,
    density: channels.includes('density') ? sampleValues(voxels, salt) : null,
    material: channels.includes('material') ? materialValues(voxels, salt) : null,
    fluid: channels.includes('fluid') ? materialValues(voxels, salt + 1) : null,
  };
}

/**
 * Products covering both types, every channel combination, and identity fields at their extremes.
 * The encoding row is what proves that a product's bytes — and therefore its content hash — are
 * the same on every runtime.
 */
export const ENCODING_FIXTURES: readonly Product[] = [
  patchFixture({face: 0, level: 0, x: 0, y: 0}, ['height', 'material'], 1, 0),
  patchFixture({face: 5, level: 17, x: 131071, y: 2}, ['height'], 2, 1),
  brickFixture({level: 0, i: -1, j: 0, k: 1}, ['material', 'density', 'fluid'], 2, 2),
  brickFixture({level: 0, i: 2147483647, j: -2147483648, k: 0}, ['density'], 1, 3),
  brickFixture({level: 0, i: 0, j: 0, k: 0}, ['fluid'], 1, 4),
];

/** 1 when encoding the product throws, 0 when it does not. */
function rejects(product: Product): number {
  try {
    encodeProduct(product);
    return 0;
  } catch {
    return 1;
  }
}

/**
 * The canonical encoding, hashed: every fixture's bytes and content hash, both profiles' planetIds,
 * and whether the encoder still refuses NaN and negative zero.
 *
 * The refusal witnesses matter as much as the bytes: a runtime whose encoder let NaN or `-0`
 * through would still produce a self-consistent report, and the difference would only show up as
 * two planets that disagree about a hash.
 */
function encodingRow(): string {
  const parts: Uint8Array[] = [];
  for (const product of ENCODING_FIXTURES) {
    parts.push(encodeProduct(product));
    parts.push(encodeUtf8(hashProduct(product)));
  }
  const seed = normalizeSeed(DEV_SEED);
  for (const profile of PROFILE_NAMES) {
    parts.push(encodeUtf8(planetId(describePlanet(seed, profile))));
  }
  const withNaN = patchFixture({face: 0, level: 0, x: 0, y: 0}, ['height'], 1, 0);
  withNaN.height![0] = Number.NaN;
  const withNegativeZero = patchFixture({face: 0, level: 0, x: 0, y: 0}, ['height'], 1, 0);
  withNegativeZero.height![0] = -0;
  parts.push(Uint8Array.of(rejects(withNaN), rejects(withNegativeZero)));
  return sha256Hex(message(parts));
}

/** Every row this harness reports, keyed by name. */
export function harnessRows(): Record<RowName, string> {
  return {
    'seed-normalize': seedRow(),
    'kernel-vectors': kernelRow(),
    // The startup self-test's own hash, reported as a row so a runtime whose kernel disagrees
    // shows up here as well as in the self-test.
    selftest: selfTestHash(),
    'encoding-vectors': encodingRow(),
  };
}
