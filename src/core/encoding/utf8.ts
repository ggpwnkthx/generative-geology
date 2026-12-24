// UTF-8, written out so the core depends on no platform encoder.
//
// `TextEncoder` and `TextDecoder` are platform globals, and tests/contracts/core-platform.test.ts
// fails on any file under src/core that names one: a planet's bytes must come from this code and
// not from whatever implementation the host ships. The rules here are the strict ones — an
// unpaired surrogate is rejected on the way in, and an overlong form, a surrogate or a point
// above U+10FFFF is rejected on the way out — so encode and decode are exact inverses.

/** Thrown when text or bytes are not well-formed Unicode. */
export class InvalidTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTextError';
  }
}

/** Two hexadecimal digits, for error messages. */
function hex(byte: number): string {
  return byte.toString(16).toUpperCase().padStart(2, '0');
}

/** Rejects lone surrogates, which no encoding can represent. */
export function assertWellFormed(text: string): void {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++; // A valid pair: skip the low surrogate.
        continue;
      }
      throw new InvalidTextError(`unpaired high surrogate U+${unit.toString(16).toUpperCase().padStart(4, '0')} at offset ${i}`);
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new InvalidTextError(`unpaired low surrogate U+${unit.toString(16).toUpperCase().padStart(4, '0')} at offset ${i}`);
    }
  }
}

/**
 * Encodes well-formed text as UTF-8.
 *
 * The returned array is exactly as long as the encoding: a view over a larger buffer would leak
 * unrelated bytes into anything that hashes it.
 *
 * @throws {InvalidTextError} if the text contains an unpaired surrogate.
 */
export function encodeUtf8(text: string): Uint8Array {
  assertWellFormed(text);
  // Three bytes per UTF-16 code unit is the worst case (a surrogate pair is four bytes).
  const bytes = new Uint8Array(text.length * 3);
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    let point = text.charCodeAt(i);
    if (point >= 0xd800 && point <= 0xdbff) {
      point = 0x10000 + ((point - 0xd800) << 10) + (text.charCodeAt(++i) - 0xdc00);
    }
    if (point < 0x80) {
      bytes[length++] = point;
    } else if (point < 0x800) {
      bytes[length++] = 0xc0 | (point >> 6);
      bytes[length++] = 0x80 | (point & 0x3f);
    } else if (point < 0x10000) {
      bytes[length++] = 0xe0 | (point >> 12);
      bytes[length++] = 0x80 | ((point >> 6) & 0x3f);
      bytes[length++] = 0x80 | (point & 0x3f);
    } else {
      bytes[length++] = 0xf0 | (point >> 18);
      bytes[length++] = 0x80 | ((point >> 12) & 0x3f);
      bytes[length++] = 0x80 | ((point >> 6) & 0x3f);
      bytes[length++] = 0x80 | (point & 0x3f);
    }
  }
  return bytes.slice(0, length);
}

/** How many code units are appended per `fromCharCode` call, so a long text cannot overflow the stack. */
const DECODE_CHUNK = 4096;

/**
 * Decodes strict UTF-8.
 *
 * @throws {InvalidTextError} if the bytes are truncated, carry a continuation byte out of place,
 * or encode an overlong form, a surrogate or a point above U+10FFFF.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  const units: number[] = [];
  let at = 0;
  while (at < bytes.length) {
    const lead = bytes[at]!;
    let point: number;
    let size: number;
    if (lead < 0x80) {
      point = lead;
      size = 1;
    } else if (lead >= 0xc2 && lead <= 0xdf) {
      point = lead & 0x1f;
      size = 2;
    } else if (lead >= 0xe0 && lead <= 0xef) {
      point = lead & 0x0f;
      size = 3;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      point = lead & 0x07;
      size = 4;
    } else {
      throw new InvalidTextError(`invalid UTF-8 lead byte 0x${hex(lead)} at offset ${at}`);
    }
    if (at + size > bytes.length) {
      throw new InvalidTextError(`truncated UTF-8 sequence at offset ${at}`);
    }
    for (let index = 1; index < size; index++) {
      const continuation = bytes[at + index]!;
      if ((continuation & 0xc0) !== 0x80) {
        throw new InvalidTextError(`invalid UTF-8 continuation byte 0x${hex(continuation)} at offset ${at + index}`);
      }
      point = (point << 6) | (continuation & 0x3f);
    }
    // A lead byte of 0xC0 or 0xC1 is rejected above, so the two- and three-byte forms can only be
    // overlong in the ranges checked here.
    if (size === 3 && point < 0x800) {
      throw new InvalidTextError(`overlong UTF-8 sequence at offset ${at}`);
    }
    if (size === 3 && point >= 0xd800 && point <= 0xdfff) {
      throw new InvalidTextError(`UTF-8 sequence encodes the surrogate U+${point.toString(16).toUpperCase().padStart(4, '0')} at offset ${at}`);
    }
    if (size === 4 && (point < 0x10000 || point > 0x10ffff)) {
      throw new InvalidTextError(`UTF-8 sequence is out of range at offset ${at}`);
    }
    if (point < 0x10000) {
      units.push(point);
    } else {
      const offset = point - 0x10000;
      units.push(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
    }
    at += size;
  }

  let text = '';
  for (let index = 0; index < units.length; index += DECODE_CHUNK) {
    text += String.fromCharCode(...units.slice(index, index + DECODE_CHUNK));
  }
  return text;
}
