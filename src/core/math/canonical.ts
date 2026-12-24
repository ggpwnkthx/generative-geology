// The canonical zero of the numeric policy.
//
// Kernel functions return `+0` and never `-0` (BUILD_PLAN.md, "Determinism and persistence"). The
// two zeros compare equal, so a caller cannot tell them apart by value — but they hash to
// different bytes, and the canonical encoder rejects `-0` on its own. Returning `-0` from a kernel
// function would therefore turn a mathematically correct answer into an unencodable one.
//
// `value === 0` is true for both zeros and false for NaN, so this maps `-0` to `+0`, leaves `+0`
// alone and passes NaN and every other value through untouched.

/** Returns `+0` for `-0` and `+0`, and `value` for everything else. */
export function canonicalZero(value: number): number {
  return value === 0 ? 0 : value;
}
