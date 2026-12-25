// How many sign-ins one address may start.
//
// Anyone can start one, and the service keeps only so many (auth/attempts.ts): beyond that the oldest
// is forgotten, so a flood would end the sign-ins of people who are in the middle of one. There is no
// user to count yet, so the client's address is counted.
import {monotonicClock, TokenBucket, type Clock} from './bucket.ts';
import type {Limits} from './config.ts';
import {LimitError} from './error.ts';

/** How many addresses are remembered. Beyond it the one that has been quiet longest is forgotten. */
export const MAX_ADDRESSES = 10_000;

/**
 * What an address is counted as, given in canonical form.
 *
 * One IPv6 customer has at least a /64 and can use a new address for every request, so those are
 * counted together. Clients whose address is not known are counted together too: letting them pass
 * would make hiding the address the way around the limit.
 */
export function addressGroup(address: string | null): string {
  if (address === null) return 'unknown';
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const groups = [...left, ...new Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return `${groups.slice(0, 4).join(':')}::/64`;
}

export class LoginLimits {
  readonly #limits: Limits;
  readonly #clock: Clock;
  readonly #maxAddresses: number;
  /** In order of last use. */
  readonly #groups = new Map<string, TokenBucket>();

  constructor(limits: Limits, clock: Clock = monotonicClock, maxAddresses: number = MAX_ADDRESSES) {
    this.#limits = limits;
    this.#clock = clock;
    this.#maxAddresses = maxAddresses;
  }

  /** Address groups remembered. */
  get size(): number {
    return this.#groups.size;
  }

  /** Counts a sign-in or a link started from this address. Throws `LimitError` when it is one too many. */
  start(address: string | null): void {
    const group = addressGroup(address);
    const bucket =
      this.#groups.get(group) ?? new TokenBucket(this.#limits.loginBurst, this.#limits.loginsPerMinute / 60, this.#clock);
    this.#groups.delete(group);
    for (const [oldest, {full}] of this.#groups) {
      if (!full && this.#groups.size < this.#maxAddresses) break;
      this.#groups.delete(oldest);
    }
    this.#groups.set(group, bucket);
    const wait = bucket.take();
    if (wait > 0) throw new LimitError('too many sign-ins were started from your address', wait);
  }
}
