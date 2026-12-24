// Reductions that do not depend on where their inputs came from.
//
// A worker pool finishes jobs in whatever order the scheduler picks, so a reduction that combines
// partial results in completion order is a determinism bug even when every partial result is
// correct. These helpers make the order explicit: either the caller's index order, or a total
// order over the values themselves, which is the only way to get a result that depends on the
// multiset of inputs and nothing else.
import {canonicalZero} from './canonical.ts';
import {sortNumbers} from './sort.ts';

/**
 * Sums in ascending index order.
 *
 * The result depends on the order of the array, by design: this is the reduction to use when the
 * array is itself produced in a fixed order, for example one contribution per patch index. Use
 * `sumInTotalOrder` when the inputs arrive in an order nobody controls.
 */
export function sumInIndexOrder(values: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i]!;
  return canonicalZero(sum);
}

/**
 * Sums in ascending numeric order, so the result depends only on the multiset of values.
 *
 * Floating-point addition is not associative, so summing the same values in two different orders
 * can differ in the last bits. Sorting first removes that difference; the cost is one sort, and
 * it is paid only where the inputs genuinely have no order.
 */
export function sumInTotalOrder(values: ArrayLike<number>): number {
  return sumInIndexOrder(sortNumbers(values));
}

/**
 * The smallest value, or NaN if any value is NaN.
 *
 * Comparisons are symmetric, so the answer does not depend on the order of the inputs. NaN
 * poisons the result rather than being skipped: a NaN in a reduction means something upstream is
 * already wrong, and hiding it would let it reach the encoder.
 */
export function minInAnyOrder(values: ArrayLike<number>): number {
  if (values.length === 0) return Infinity;
  let best = values[0]!;
  for (let i = 1; i < values.length; i++) {
    const value = values[i]!;
    if (value !== value) return NaN;
    if (value < best) best = value;
  }
  return canonicalZero(best);
}

/** The largest value, or NaN if any value is NaN. Order-independent, like `minInAnyOrder`. */
export function maxInAnyOrder(values: ArrayLike<number>): number {
  if (values.length === 0) return -Infinity;
  let best = values[0]!;
  for (let i = 1; i < values.length; i++) {
    const value = values[i]!;
    if (value !== value) return NaN;
    if (value > best) best = value;
  }
  return canonicalZero(best);
}
