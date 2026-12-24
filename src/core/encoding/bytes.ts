// The canonical byte encoding: fixed field order, little-endian, no NaN and no negative zero.
//
// BUILD_PLAN.md, "Service protocol": products use one canonical binary encoding, and the content
// hash is SHA-256 of those bytes. Canonical means two values that mean the same thing have the
// same bytes, so a hash can stand for a product. Three rules do that work:
//
//   - every field is written in the order the format defines, never in the order a caller happens
//     to hold them;
//   - every multi-byte field is little-endian, so the host's byte order cannot leak in (the
//     startup self-test refuses a big-endian host for the same reason);
//   - a double is written only when it is a real number that is not negative zero. NaN has many
//     bit patterns and `-0` hashes differently from `+0`, so both would let two encodings of one
//     value disagree. Infinity is allowed: it is exactly representable and some fields, such as a
//     conservative bound, are legitimately infinite.
//
// The decoder enforces the same rules rather than trusting the encoder: bytes that carry NaN or
// `-0`, or that end early, are refused, so a product that came from somewhere else cannot enter
// the world in a non-canonical form.
import {decodeUtf8, encodeUtf8} from './utf8.ts';

/** Thrown when a value cannot be written canonically. */
export class EncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncodingError';
  }
}

/** Thrown when bytes are not a canonical encoding. */
export class DecodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DecodingError';
  }
}

const TWO_32 = 4294967296;
const TWO_64 = 1n << 64n;
const I32_MIN = -2147483648;
const I32_MAX = 2147483647;

/** Writes canonical bytes. Every method appends; nothing rewrites what is already written. */
export class CanonicalWriter {
  #buffer = new Uint8Array(256);
  #length = 0;

  /** Bytes written so far. */
  get length(): number {
    return this.#length;
  }

  #reserve(extra: number): void {
    const needed = this.#length + extra;
    if (needed <= this.#buffer.length) return;
    let size = this.#buffer.length;
    while (size < needed) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.#buffer.subarray(0, this.#length));
    this.#buffer = next;
  }

  #byte(value: number): void {
    this.#reserve(1);
    this.#buffer[this.#length++] = value & 0xff;
  }

  /** An unsigned 8-bit integer. */
  u8(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw new EncodingError(`u8 must be an integer in [0, 255], got ${value}`);
    }
    this.#byte(value);
    return this;
  }

  /** An unsigned 32-bit integer, least significant byte first. */
  u32(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value >= TWO_32) {
      throw new EncodingError(`u32 must be an integer in [0, 2^32), got ${value}`);
    }
    this.#byte(value);
    this.#byte(value >>> 8);
    this.#byte(value >>> 16);
    this.#byte(value >>> 24);
    return this;
  }

  /** A signed 32-bit integer, least significant byte first. */
  i32(value: number): this {
    if (!Number.isInteger(value) || value < I32_MIN || value > I32_MAX) {
      throw new EncodingError(`i32 must be an integer in [-2^31, 2^31), got ${value}`);
    }
    return this.u32(value < 0 ? value + TWO_32 : value);
  }

  /** An unsigned 64-bit integer, least significant byte first. */
  u64(value: bigint): this {
    if (typeof value !== 'bigint' || value < 0n || value >= TWO_64) {
      throw new EncodingError(`u64 must be a bigint in [0, 2^64), got ${value}`);
    }
    this.u32(Number(value & 0xffffffffn));
    this.u32(Number((value >> 32n) & 0xffffffffn));
    return this;
  }

  /**
   * A double, least significant byte first.
   *
   * @throws {EncodingError} for NaN and for negative zero.
   */
  f64(value: number): this {
    if (typeof value !== 'number') {
      throw new EncodingError(`f64 must be a number, got ${typeof value}`);
    }
    if (value !== value) {
      throw new EncodingError('NaN is not encodable: its bit pattern is not unique');
    }
    if (Object.is(value, -0)) {
      throw new EncodingError('-0 is not encodable: it hashes differently from +0');
    }
    this.#reserve(8);
    const view = new DataView(this.#buffer.buffer, this.#buffer.byteOffset, this.#buffer.byteLength);
    view.setFloat64(this.#length, value, true);
    this.#length += 8;
    return this;
  }

  /** A byte string, prefixed with its length as a u32. */
  bytes(value: Uint8Array): this {
    if (!(value instanceof Uint8Array)) {
      throw new EncodingError('bytes must be a Uint8Array');
    }
    if (value.length >= TWO_32) {
      throw new EncodingError(`bytes must be shorter than 2^32 bytes, got ${value.length}`);
    }
    this.u32(value.length);
    this.#reserve(value.length);
    this.#buffer.set(value, this.#length);
    this.#length += value.length;
    return this;
  }

  /** Text, prefixed with its UTF-8 length as a u32. */
  text(value: string): this {
    if (typeof value !== 'string') {
      throw new EncodingError(`text must be a string, got ${typeof value}`);
    }
    let encoded: Uint8Array;
    try {
      encoded = encodeUtf8(value);
    } catch (error) {
      throw new EncodingError((error as Error).message);
    }
    return this.bytes(encoded);
  }

  /** The bytes written so far, as an array of exactly that length. */
  finish(): Uint8Array {
    return this.#buffer.slice(0, this.#length);
  }
}

/** Reads canonical bytes. Every method refuses to read past the end of the input. */
export class CanonicalReader {
  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  #at = 0;

  constructor(bytes: Uint8Array) {
    if (!(bytes instanceof Uint8Array)) {
      throw new DecodingError('canonical input must be a Uint8Array');
    }
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Bytes consumed so far. */
  get offset(): number {
    return this.#at;
  }

  /** Bytes left to read. */
  get remaining(): number {
    return this.#bytes.length - this.#at;
  }

  #take(count: number): number {
    if (count > this.remaining) {
      throw new DecodingError(
        `unexpected end of input: ${count} bytes needed at offset ${this.#at}, ${this.remaining} left`,
      );
    }
    const at = this.#at;
    this.#at += count;
    return at;
  }

  /** An unsigned 8-bit integer. */
  u8(): number {
    return this.#bytes[this.#take(1)]!;
  }

  /** An unsigned 32-bit integer, least significant byte first. */
  u32(): number {
    return this.#view.getUint32(this.#take(4), true);
  }

  /** A signed 32-bit integer, least significant byte first. */
  i32(): number {
    return this.#view.getInt32(this.#take(4), true);
  }

  /** An unsigned 64-bit integer, least significant byte first. */
  u64(): bigint {
    const at = this.#take(8);
    return BigInt(this.#view.getUint32(at, true)) | (BigInt(this.#view.getUint32(at + 4, true)) << 32n);
  }

  /**
   * A double, least significant byte first.
   *
   * @throws {DecodingError} for NaN and for negative zero, which no canonical encoding contains.
   */
  f64(): number {
    const value = this.#view.getFloat64(this.#take(8), true);
    if (value !== value) {
      throw new DecodingError(`NaN at offset ${this.#at - 8} is not a canonical value`);
    }
    if (Object.is(value, -0)) {
      throw new DecodingError(`-0 at offset ${this.#at - 8} is not a canonical value`);
    }
    return value;
  }

  /** A byte string, prefixed with its length as a u32. Copied, so it does not alias the input. */
  bytes(): Uint8Array {
    const length = this.u32();
    return this.#bytes.slice(this.#take(length), this.#at);
  }

  /** Text, prefixed with its UTF-8 length as a u32. */
  text(): string {
    const encoded = this.bytes();
    try {
      return decodeUtf8(encoded);
    } catch (error) {
      throw new DecodingError((error as Error).message);
    }
  }

  /** Refuses trailing bytes: a canonical encoding ends exactly where its last field ends. */
  end(): void {
    if (this.remaining !== 0) {
      throw new DecodingError(`${this.remaining} trailing byte(s) after the last field at offset ${this.#at}`);
    }
  }
}
