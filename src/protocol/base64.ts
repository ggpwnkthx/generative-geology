// Base64, written out so the protocol depends on no platform encoder.
//
// An edit response carries rebuilt products inside JSON, so their canonical bytes travel as
// base64. `Buffer`, `btoa` and `atob` are platform APIs and the protocol is shared by the service
// and the browser client, so the conversion lives here.
//
// Decoding is strict: the padding must be where canonical base64 puts it, the alphabet must be the
// standard one, and the unused bits of the final group must be zero. A lax decoder would let two
// different texts decode to the same bytes, which is exactly what a canonical encoding exists to
// prevent.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The value of each base64 digit, or -1 for a character that is not one. */
const VALUES = new Int8Array(128).fill(-1);
for (let index = 0; index < ALPHABET.length; index++) VALUES[ALPHABET.charCodeAt(index)] = index;

/** The base64 text of a byte string, with padding. */
export function encodeBase64(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('encodeBase64 expects a Uint8Array');
  let text = '';
  let index = 0;
  for (; index + 3 <= bytes.length; index += 3) {
    const group = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    text += ALPHABET[(group >> 18) & 0x3f];
    text += ALPHABET[(group >> 12) & 0x3f];
    text += ALPHABET[(group >> 6) & 0x3f];
    text += ALPHABET[group & 0x3f];
  }
  const remaining = bytes.length - index;
  if (remaining === 1) {
    const group = bytes[index]! << 16;
    text += ALPHABET[(group >> 18) & 0x3f];
    text += ALPHABET[(group >> 12) & 0x3f];
    text += '==';
  } else if (remaining === 2) {
    const group = (bytes[index]! << 16) | (bytes[index + 1]! << 8);
    text += ALPHABET[(group >> 18) & 0x3f];
    text += ALPHABET[(group >> 12) & 0x3f];
    text += ALPHABET[(group >> 6) & 0x3f];
    text += '=';
  }
  return text;
}

/** The value of a base64 digit, or -1. */
function digit(character: string): number {
  const code = character.charCodeAt(0);
  return code < 128 ? VALUES[code]! : -1;
}

/**
 * The bytes of canonical base64 text, or null when the text is not canonical base64.
 *
 * Null rather than a thrown error: a malformed field in a message is a parse failure, and the
 * caller reports it like any other.
 */
export function decodeBase64(text: string): Uint8Array | null {
  if (typeof text !== 'string') return null;
  const length = text.length;
  if (length % 4 !== 0) return null;
  if (length === 0) return new Uint8Array(0);

  let padding = 0;
  if (text[length - 1] === '=') padding++;
  if (length >= 2 && text[length - 2] === '=') padding++;
  const groups = length / 4;
  const bytes = new Uint8Array(groups * 3 - padding);

  for (let group = 0; group < groups; group++) {
    const at = group * 4;
    const last = group === groups - 1;
    const values: number[] = [];
    for (let offset = 0; offset < 4; offset++) {
      const character = text[at + offset]!;
      if (character === '=') {
        // Padding is allowed only in the last group, and only in its final one or two places.
        if (!last || offset < 4 - padding) return null;
        values.push(0);
        continue;
      }
      const value = digit(character);
      if (value < 0) return null;
      values.push(value);
    }
    const packed = (values[0]! << 18) | (values[1]! << 12) | (values[2]! << 6) | values[3]!;
    const out = group * 3;
    if (out < bytes.length) bytes[out] = (packed >> 16) & 0xff;
    if (out + 1 < bytes.length) bytes[out + 1] = (packed >> 8) & 0xff;
    if (out + 2 < bytes.length) bytes[out + 2] = packed & 0xff;
    if (last && padding > 0) {
      // The bits the padding discards must be zero, or two texts would decode to the same bytes.
      const discarded = padding === 1 ? packed & 0xff : packed & 0xffff;
      if (discarded !== 0) return null;
    }
  }
  return bytes;
}
