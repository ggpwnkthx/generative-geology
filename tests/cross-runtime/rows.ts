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
  BRICK_CHANNELS,
  CanonicalWriter,
  DEV_SEED,
  FACE_COUNT,
  MAX_BRICK_INDEX,
  MAX_PATCH_LEVEL,
  MIN_BRICK_INDEX,
  PROFILE_NAMES,
  RELEASE_PARAMETERS,
  brickAt,
  brickHalo,
  brickIdToString,
  brickOrigin,
  cellAt,
  cellNeighbors,
  cellsPerSide,
  describePlanet,
  encodeProduct,
  encodeUtf8,
  flowDirection,
  hashProduct,
  normalizeSeed,
  packBrickId,
  packPatchId,
  patchIdToString,
  planetId,
  qscForward,
  qscInverse,
  requestBrick,
  requestFeatures,
  requestPatch,
  scaleVector,
  selfTestHash,
  sin,
  surfaceNormal,
  surfaceSlope,
  tangentStencil,
  type BrickProduct,
  type Channel,
  type PatchProduct,
  type Product,
  type Vec3,
} from '../../src/core/index.ts';
import {VECTORS, evaluateVector} from '../numerics/vectors.ts';
import {at, dig, tunnelDigs, volumeContext} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';
import {sha256Hex} from './sha256.ts';

/** The rows, in the order they are reported. */
export const ROW_NAMES = ['seed-normalize', 'kernel-vectors', 'selftest', 'encoding-vectors', 'partition-vectors', 'slice-products'] as const;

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
  const edge = (at: number): Float64Array => sampleValues(quads + 1, salt + at);
  return {
    type: 'patch',
    id,
    channels,
    quads,
    height: channels.includes('height') ? sampleValues(samples, salt) : null,
    coarserEdges: channels.includes('height') && id.level > 0 ? {e: edge(1), n: edge(2), w: edge(3), s: edge(4)} : null,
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
 * Products covering every type, every channel combination, and identity fields at their extremes.
 * The encoding row is what proves that a product's bytes — and therefore its content hash — are
 * the same on every runtime.
 */
export const ENCODING_FIXTURES: readonly Product[] = [
  patchFixture({face: 0, level: 0, x: 0, y: 0}, ['height', 'material'], 1, 0),
  patchFixture({face: 5, level: 17, x: 131071, y: 2}, ['height'], 2, 1),
  brickFixture({level: 0, i: -1, j: 0, k: 1}, ['material', 'density', 'fluid'], 2, 2),
  brickFixture({level: 0, i: 2147483647, j: -2147483648, k: 0}, ['density'], 1, 3),
  brickFixture({level: 0, i: 0, j: 0, k: 0}, ['fluid'], 1, 4),
  {
    type: 'features',
    id: {face: 3, level: 9, x: 511, y: 0},
    channels: ['features'],
    features: [
      {
        id: 'e0000500000',
        type: 'fault',
        step: 5,
        ordinal: 0,
        pieces: [{crust: 1, lowMeters: -Infinity, highMeters: Infinity, points: [{x: 1.5, y: -2, z: 0, radiusMeters: 0}]}],
      },
      {id: 'é', type: 'cavity', step: 4294967295, ordinal: 1, pieces: []},
    ],
  },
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

/**
 * Generated geology: hashes of a few products of the hand-written slice, natural and dug, and the
 * level at which the water came to rest. Everything the surface and the volume are computed from
 * goes into these, so an engine that rounds one step differently cannot give the same row.
 *
 * All but one lie at the caves, so that a single sub-basin has to be refined.
 */
function sliceRow(): string {
  const context = volumeContext();
  const {planet} = context;
  const {edits, results} = dig(context, tunnelDigs('Joining shaft'));
  const products: Product[] = [];
  for (const level of [3, 6, 13, 17]) {
    products.push(requestPatch(cellAt(place(0.86, 45.0005), level), ['height', 'material'], {...context, edits}));
  }
  products.push(requestFeatures(cellAt(place(0.8602, 45.0017), 12), planet));
  for (const point of [
    at(0.86, 45.00045, 231), // the mouth of the cave, at the ground
    at(0.8602518, 45.0016639, 207), // the shaft, where the water stands
    at(0.8602248, 45.0017988, 196.5), // the flooded cavity
  ]) {
    const id = brickAt(point, planet.parameters);
    products.push(requestBrick(id, BRICK_CHANNELS, context), requestBrick(id, BRICK_CHANNELS, {...context, edits}));
  }
  const writer = new CanonicalWriter();
  for (const {body, bricks, fluidBricks, patches} of results) {
    writer.u32(bricks.length).u32(fluidBricks.length).u32(patches.length).f64(body?.levelMeters ?? Infinity);
  }
  return sha256Hex(message([writer.finish(), ...products.map(product => encodeUtf8(hashProduct(product)))]));
}

/** Grid lines per half side in the partition row: 2/24 is not dyadic, so most points are inexact. */
const PARTITION_STEPS = 24;

/** The levels the partition row asks for an owner at: a face, the plan's levels, and the finest. */
const PARTITION_LEVELS: readonly number[] = [0, 1, 7, 17, MAX_PATCH_LEVEL];

/** A bumpy planet built from the core's own sine, for the normals in the partition row. */
function bumpyPosition(direction: Vec3): Vec3 {
  const height = 2000 * sin(17 * direction.x - 5 * direction.y + 1) + 300 * sin(90 * direction.z + 40 * direction.y);
  return scaleVector(direction, RELEASE_PARAMETERS.planetRadiusMeters + height);
}

/**
 * The partition: directions, face coordinates, owners, packed IDs, neighbours, bricks and surface
 * geometry, over a grid on all six faces that includes every edge, corner, diagonal and centre.
 *
 * Every double goes in bit for bit, through the canonical writer, which would refuse a negative
 * zero. Each point is also asked for a few ulps away, where an engine that rounded differently
 * would be the first to pick another owner.
 */
function partitionRow(): string {
  const writer = new CanonicalWriter();
  const vector = (v: Vec3): void => {
    writer.f64(v.x).f64(v.y).f64(v.z);
  };
  const nudge = 1 + 4 * Number.EPSILON;
  for (let face = 0; face < FACE_COUNT; face++) {
    for (let column = -PARTITION_STEPS; column <= PARTITION_STEPS; column++) {
      for (let row = -PARTITION_STEPS; row <= PARTITION_STEPS; row++) {
        const direction = qscInverse({face, u: column / PARTITION_STEPS, v: row / PARTITION_STEPS});
        vector(direction);
        const point = qscForward(direction);
        writer.u8(point.face).f64(point.u).f64(point.v);
        const nudged = {x: direction.x * nudge, y: direction.y, z: direction.z};
        for (const level of PARTITION_LEVELS) {
          writer.u64(packPatchId(cellAt(direction, level)));
          writer.u64(packPatchId(cellAt(nudged, level)));
        }
        const position = bumpyPosition(direction);
        const brick = brickAt(position, RELEASE_PARAMETERS);
        writer.u64(packBrickId(brick));
        vector(brickOrigin(brick, RELEASE_PARAMETERS));

        const [east, north, west, south] = tangentStencil(direction, 1e-5);
        const normal = surfaceNormal(
          bumpyPosition(east),
          bumpyPosition(north),
          bumpyPosition(west),
          bumpyPosition(south),
        );
        vector(normal);
        writer.f64(surfaceSlope(normal, direction));
        const flow = flowDirection(normal, direction);
        writer.u8(flow === null ? 0 : 1);
        if (flow !== null) vector(flow);
      }
    }
    for (const level of PARTITION_LEVELS) {
      const last = cellsPerSide(level) - 1;
      for (const id of [
        {face, level, x: 0, y: 0},
        {face, level, x: last, y: 0},
        {face, level, x: last, y: last},
        {face, level, x: 0, y: Math.floor(last / 3)},
        {face, level, x: Math.floor(last / 3), y: last},
      ]) {
        writer.text(patchIdToString(id));
        for (const neighbor of cellNeighbors(id)) {
          if (neighbor.kind === 'missing') writer.u8(0);
          else writer.u8(1).u64(packPatchId(neighbor.id)).u8(neighbor.turns);
        }
      }
    }
  }
  for (const index of [MIN_BRICK_INDEX + 1, -1, 0, MAX_BRICK_INDEX - 1]) {
    for (const brick of brickHalo({level: 0, i: index, j: -index - 1, k: 0})) writer.text(brickIdToString(brick));
  }
  return sha256Hex(writer.finish());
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
    'partition-vectors': partitionRow(),
    'slice-products': sliceRow(),
  };
}
