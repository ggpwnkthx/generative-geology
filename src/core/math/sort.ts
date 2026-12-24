// Sorting with a total order, and without the engine's sort or the locale.
//
// `Array.prototype.sort` without a comparator sorts by string conversion, which is both
// engine-visible and wrong for numbers; with a comparator it is only as deterministic as the
// comparator is total. `localeCompare` and `toLocaleString` make the answer depend on the host's
// locale data. So this module supplies the order itself and its own merge sort, and it refuses to
// guess: `sortByKeys` throws when two items have equal keys, because a tie left to the sort's
// stability would make the output depend on the order the items arrived in — which, behind a
// worker pool, is scheduling.
/**
 * Orders two numbers completely: -Infinity < … < -0 < +0 < … < +Infinity < NaN.
 *
 * NaN is placed last and compares equal to itself, and the two zeros are told apart, so the order
 * is total and antisymmetric. Without the NaN rule a comparison function would be inconsistent
 * and a sort could produce different results on different engines.
 */
export function compareNumbers(a: number, b: number): number {
  if (a !== a) return b !== b ? 0 : 1;
  if (b !== b) return -1;
  if (a === 0 && b === 0) {
    // 1/-0 is -Infinity and 1/+0 is +Infinity, which is the only way to tell the zeros apart
    // without a sign-bit intrinsic.
    const aNegative = 1 / a === -Infinity;
    const bNegative = 1 / b === -Infinity;
    if (aNegative === bNegative) return 0;
    return aNegative ? -1 : 1;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Merges two already-sorted runs, taking from the left on ties. */
function merge<T>(left: readonly T[], right: readonly T[], compare: (a: T, b: T) => number): T[] {
  const merged: T[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    merged.push(compare(left[i]!, right[j]!) <= 0 ? left[i++]! : right[j++]!);
  }
  while (i < left.length) merged.push(left[i++]!);
  while (j < right.length) merged.push(right[j++]!);
  return merged;
}

/** A top-down merge sort. Written out so no engine's sort is anywhere near a hashed result. */
function mergeSort<T>(items: readonly T[], compare: (a: T, b: T) => number): T[] {
  if (items.length < 2) return [...items];
  const middle = Math.floor(items.length / 2);
  return merge(mergeSort(items.slice(0, middle), compare), mergeSort(items.slice(middle), compare), compare);
}

/**
 * Returns the values in ascending order.
 *
 * Equal values are indistinguishable, and the two zeros and NaN are ordered by `compareNumbers`,
 * so the output is a function of the multiset of inputs alone: the same values in any order give
 * the same array.
 */
export function sortNumbers(values: ArrayLike<number>): number[] {
  return mergeSort(Array.from(values), compareNumbers);
}

/** Compares two key tuples lexicographically with `compareNumbers`. */
function compareKeys(a: readonly number[], b: readonly number[]): number {
  const length = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < length; i++) {
    const order = compareNumbers(a[i]!, b[i]!);
    if (order !== 0) return order;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

/**
 * Returns the items ordered by their key tuples, or throws if two items share a key.
 *
 * The key tuple is the complete tie-break: it must decide every pair. When it does not, the order
 * of the two items would be decided by the sort's stability, which means by the order the items
 * were collected in — the one thing generation code may not depend on. A caller that can have
 * ties adds a discriminator to the key (an ID, an index) rather than relying on arrival order.
 */
export function sortByKeys<T>(items: readonly T[], keys: (item: T) => readonly number[]): T[] {
  const keyed = items.map(item => ({item, key: keys(item)}));
  const sorted = mergeSort(keyed, (a, b) => compareKeys(a.key, b.key));
  for (let i = 1; i < sorted.length; i++) {
    if (compareKeys(sorted[i - 1]!.key, sorted[i]!.key) === 0) {
      throw new Error('sortByKeys: two items have equal keys, so the order would depend on arrival order');
    }
  }
  return sorted.map(entry => entry.item);
}

/** True when the values are in ascending order under `compareNumbers`. */
export function isSorted(values: ArrayLike<number>): boolean {
  for (let i = 1; i < values.length; i++) {
    if (compareNumbers(values[i - 1]!, values[i]!) > 0) return false;
  }
  return true;
}
