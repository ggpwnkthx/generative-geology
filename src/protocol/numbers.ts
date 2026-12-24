// The integer ranges the protocol accepts, shared so two parsers cannot drift apart.
//
// They are the ranges of the canonical encoding's fields: identity fields are unsigned 32-bit or
// signed 32-bit integers, and a count is unsigned. A value outside them is refused before it can
// reach a key, an index or an encoder.

const MAX_UNSIGNED = 4294967295;
const MIN_SIGNED = -2147483648;
const MAX_SIGNED = 2147483647;

/** True when the value is an integer in [0, 2^32). */
export function isUnsigned32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UNSIGNED;
}

/** True when the value is an integer in [-2^31, 2^31). */
export function isSigned32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_SIGNED && value <= MAX_SIGNED;
}
