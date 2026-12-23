// The single owner of seed text.
//
// A planet is identified by the bytes of its seed, so those bytes are decided once and never
// re-derived. This module is the only place in the project that may call
// `String.prototype.normalize`: runtimes ship different Unicode versions, and a second
// normalization inside a generation path could silently change an existing planet. The service
// calls `normalizeSeed` once, when a world is created, and stores the bytes beside the original
// text (BUILD_PLAN.md, "Data and API").
//
// Everything here is pure: no platform APIs, no I/O, no clock.

/** The one seed every development and test path uses. */
export const DEV_SEED = 'planetary-geology-dev-seed';

/** Thrown when seed text is not well-formed Unicode. */
export class InvalidSeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSeedError';
  }
}

/**
 * Normalizes seed text to NFC and returns its UTF-8 bytes.
 *
 * @throws {InvalidSeedError} if the text contains an unpaired surrogate.
 */
export function normalizeSeed(text: string): Uint8Array {
  assertWellFormed(text);
  return utf8Encode(text.normalize('NFC'));
}

/** Rejects lone surrogates, which no encoding can represent. */
function assertWellFormed(text: string): void {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++; // A valid pair: skip the low surrogate.
        continue;
      }
      throw new InvalidSeedError(`unpaired high surrogate ${codeUnit(unit)} at offset ${i}`);
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new InvalidSeedError(`unpaired low surrogate ${codeUnit(unit)} at offset ${i}`);
    }
  }
}

function codeUnit(unit: number): string {
  return `U+${unit.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Encodes well-formed text as UTF-8. Written out rather than taken from `TextEncoder` so that the
 * core depends on no platform API; the input is assumed to have passed `assertWellFormed`.
 */
function utf8Encode(text: string): Uint8Array {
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
