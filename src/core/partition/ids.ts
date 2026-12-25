// Surface-cell and brick identifiers: which ones exist, and their packed forms.
//
// Both kinds pack into 64 bits, as an unsigned BigInt or as a string of a kind letter and sixteen
// lowercase hexadecimal digits:
//
//   patch   face:3 | level:5 | x:28 | y:28        'p' + 16 digits
//   brick   level:4 | i:20 | j:20 | k:20          'b' + 16 digits
//
// Fields run from the most significant bit down, so BigInt order, string order and field-by-field
// order are the same. A brick's i, j and k are stored offset by 2^19, which keeps that true across
// zero. The letter keeps a brick's string from ever being read as a patch's.
//
// One ID has one encoding. The fields have fixed widths and the unpackers accept only values the
// packers can produce, so any other bit pattern — a face of 6, an x outside its level, a non-zero
// brick level, an uppercase digit — is an error and never a second name for some cell.
import {DecodingError, EncodingError} from '../encoding/bytes.ts';
import type {BrickId, PatchId} from '../encoding/products.ts';
import {FACE_COUNT} from './qsc.ts';

/**
 * The finest quadtree level an ID can name. Level 28 cells are about 4 cm across on the planet of
 * docs/numbers.md; its finest render patch is level 17, whose quads are level 23 cells.
 */
export const MAX_PATCH_LEVEL = 28;

/** The one brick level of the prototype. The field exists so that a hierarchy keeps the ID width. */
export const BRICK_LEVEL = 0;

/** Bits per brick axis, sign included. */
export const BRICK_AXIS_BITS = 20;

/** The range of i, j and k. At 16 m per brick it reaches 8,388 km from the planet's centre. */
export const MIN_BRICK_INDEX = -524288;
export const MAX_BRICK_INDEX = 524287;

const COORDINATE_BITS = 28n;
const COORDINATE_MASK = (1n << COORDINATE_BITS) - 1n;
const LEVEL_SHIFT = 56n;
const LEVEL_MASK = 31n;
const FACE_SHIFT = 61n;

const AXIS_BITS = 20n;
const AXIS_MASK = (1n << AXIS_BITS) - 1n;
const BRICK_LEVEL_SHIFT = 60n;

const LIMIT_64 = 1n << 64n;
const HEX_DIGITS = 16;

function isIntegerIn(value: number, low: number, high: number): boolean {
  return Number.isInteger(value) && value >= low && value <= high;
}

/**
 * Cells along one side of a face at a level: 2^level.
 *
 * @throws {RangeError} when the level is not an integer in [0, MAX_PATCH_LEVEL].
 */
export function cellsPerSide(level: number): number {
  if (!isIntegerIn(level, 0, MAX_PATCH_LEVEL)) {
    throw new RangeError(`a patch level is an integer in [0, ${MAX_PATCH_LEVEL}], got ${level}`);
  }
  return 1 << level;
}

/** True when the four numbers name a cell that exists. */
export function isPatchId(id: PatchId): boolean {
  if (!isIntegerIn(id.face, 0, FACE_COUNT - 1) || !isIntegerIn(id.level, 0, MAX_PATCH_LEVEL)) return false;
  const last = cellsPerSide(id.level) - 1;
  return isIntegerIn(id.x, 0, last) && isIntegerIn(id.y, 0, last);
}

/** True when the four numbers name a brick inside the lattice's range, at the one level there is. */
export function isBrickId(id: BrickId): boolean {
  return (
    id.level === BRICK_LEVEL &&
    isIntegerIn(id.i, MIN_BRICK_INDEX, MAX_BRICK_INDEX) &&
    isIntegerIn(id.j, MIN_BRICK_INDEX, MAX_BRICK_INDEX) &&
    isIntegerIn(id.k, MIN_BRICK_INDEX, MAX_BRICK_INDEX)
  );
}

function describePatch(id: PatchId): string {
  return `(face ${id.face}, level ${id.level}, x ${id.x}, y ${id.y})`;
}

function describeBrick(id: BrickId): string {
  return `(level ${id.level}, i ${id.i}, j ${id.j}, k ${id.k})`;
}

/** @throws {RangeError} when no such cell exists. */
export function assertPatchId(id: PatchId): void {
  if (!isPatchId(id)) throw new RangeError(`no such surface cell: ${describePatch(id)}`);
}

/** @throws {RangeError} when no such brick exists. */
export function assertBrickId(id: BrickId): void {
  if (!isBrickId(id)) throw new RangeError(`no such brick: ${describeBrick(id)}`);
}

/**
 * A cell's ID as an unsigned 64-bit integer.
 *
 * @throws {EncodingError} when no such cell exists.
 */
export function packPatchId(id: PatchId): bigint {
  if (!isPatchId(id)) throw new EncodingError(`no such surface cell: ${describePatch(id)}`);
  return (
    (BigInt(id.face) << FACE_SHIFT) |
    (BigInt(id.level) << LEVEL_SHIFT) |
    (BigInt(id.x) << COORDINATE_BITS) |
    BigInt(id.y)
  );
}

/**
 * The cell a packed integer names.
 *
 * @throws {DecodingError} for any integer `packPatchId` cannot return.
 */
export function unpackPatchId(packed: bigint): PatchId {
  if (packed < 0n || packed >= LIMIT_64) throw new DecodingError('a packed patch ID is an unsigned 64-bit integer');
  const id: PatchId = {
    face: Number(packed >> FACE_SHIFT),
    level: Number((packed >> LEVEL_SHIFT) & LEVEL_MASK),
    x: Number((packed >> COORDINATE_BITS) & COORDINATE_MASK),
    y: Number(packed & COORDINATE_MASK),
  };
  if (!isPatchId(id)) throw new DecodingError(`no such surface cell: ${describePatch(id)}`);
  return id;
}

/**
 * A brick's ID as an unsigned 64-bit integer. At level 0 it needs 60 bits.
 *
 * @throws {EncodingError} when no such brick exists.
 */
export function packBrickId(id: BrickId): bigint {
  if (!isBrickId(id)) throw new EncodingError(`no such brick: ${describeBrick(id)}`);
  return (
    (BigInt(id.level) << BRICK_LEVEL_SHIFT) |
    (BigInt(id.i - MIN_BRICK_INDEX) << (2n * AXIS_BITS)) |
    (BigInt(id.j - MIN_BRICK_INDEX) << AXIS_BITS) |
    BigInt(id.k - MIN_BRICK_INDEX)
  );
}

/**
 * The brick a packed integer names.
 *
 * @throws {DecodingError} for any integer `packBrickId` cannot return, a non-zero level included.
 */
export function unpackBrickId(packed: bigint): BrickId {
  if (packed < 0n || packed >= LIMIT_64) throw new DecodingError('a packed brick ID is an unsigned 64-bit integer');
  const id: BrickId = {
    level: Number(packed >> BRICK_LEVEL_SHIFT),
    i: Number((packed >> (2n * AXIS_BITS)) & AXIS_MASK) + MIN_BRICK_INDEX,
    j: Number((packed >> AXIS_BITS) & AXIS_MASK) + MIN_BRICK_INDEX,
    k: Number(packed & AXIS_MASK) + MIN_BRICK_INDEX,
  };
  if (!isBrickId(id)) throw new DecodingError(`no such brick: ${describeBrick(id)}`);
  return id;
}

function toText(kind: 'p' | 'b', packed: bigint): string {
  return kind + packed.toString(16).padStart(HEX_DIGITS, '0');
}

function fromText(kind: 'p' | 'b', text: string): bigint {
  const digits = text.slice(1);
  if (text[0] !== kind || !/^[0-9a-f]{16}$/.test(digits) || digits.length !== HEX_DIGITS) {
    throw new DecodingError(`expected "${kind}" and ${HEX_DIGITS} lowercase hexadecimal digits`);
  }
  return BigInt(`0x${digits}`);
}

/** A cell's ID as text. @throws {EncodingError} when no such cell exists. */
export function patchIdToString(id: PatchId): string {
  return toText('p', packPatchId(id));
}

/** The cell a text names. @throws {DecodingError} for any text `patchIdToString` cannot return. */
export function patchIdFromString(text: string): PatchId {
  return unpackPatchId(fromText('p', text));
}

/** A brick's ID as text. @throws {EncodingError} when no such brick exists. */
export function brickIdToString(id: BrickId): string {
  return toText('b', packBrickId(id));
}

/** The brick a text names. @throws {DecodingError} for any text `brickIdToString` cannot return. */
export function brickIdFromString(text: string): BrickId {
  return unpackBrickId(fromText('b', text));
}
