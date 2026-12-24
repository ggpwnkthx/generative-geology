// The single owner of seed text.
//
// A planet is identified by the bytes of its seed, so those bytes are decided once and never
// re-derived. This module is the only place in the project that may call
// `String.prototype.normalize`: runtimes ship different Unicode versions, and a second
// normalization inside a generation path could silently change an existing planet. The service
// calls `normalizeSeed` once, when a world is created, and stores the bytes beside the original
// text (BUILD_PLAN.md, "Data and API").
//
// The UTF-8 encoding itself lives in encoding/utf8.ts, because the canonical encoder needs the
// same rules and must not depend on a platform `TextEncoder`. Only the normalization is owned
// here.
//
// Everything here is pure: no platform APIs, no I/O, no clock.
import {InvalidTextError, assertWellFormed, encodeUtf8} from './encoding/utf8.ts';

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
 * The text is checked before it is normalized, so an error names an offset in the text the caller
 * passed rather than in the normalized form.
 *
 * @throws {InvalidSeedError} if the text contains an unpaired surrogate.
 */
export function normalizeSeed(text: string): Uint8Array {
  try {
    assertWellFormed(text);
    return encodeUtf8(text.normalize('NFC'));
  } catch (error) {
    if (error instanceof InvalidTextError) throw new InvalidSeedError(error.message);
    throw error;
  }
}
