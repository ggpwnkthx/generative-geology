// A token bucket: an amount that is used up at once or slowly, and comes back at a steady rate.

/** Milliseconds that never go backwards. Tests pass their own, so none of them has to wait. */
export type Clock = () => number;

export const monotonicClock: Clock = () => performance.now();

/** Absorbs the rounding of a refill, so that waiting as long as told to is always long enough. */
const ROUNDING = 1e-6;

export class TokenBucket {
  readonly #capacity: number;
  readonly #perMs: number;
  readonly #clock: Clock;
  #tokens: number;
  #updatedAt: number;

  constructor(capacity: number, perSecond: number, clock: Clock) {
    this.#capacity = capacity;
    this.#perMs = perSecond / 1000;
    this.#clock = clock;
    this.#tokens = capacity;
    this.#updatedAt = clock();
  }

  /** What is left. Negative after `spend` has taken more than there was. */
  get tokens(): number {
    const now = this.#clock();
    this.#tokens = Math.min(this.#capacity, this.#tokens + (now - this.#updatedAt) * this.#perMs);
    this.#updatedAt = now;
    return this.#tokens;
  }

  /** True when the bucket is as good as a new one. */
  get full(): boolean {
    return this.tokens >= this.#capacity;
  }

  /** How long until this amount is there. An amount above the capacity waits for a full bucket. */
  waitMs(amount: number): number {
    const missing = Math.min(amount, this.#capacity) - this.tokens;
    return missing <= ROUNDING ? 0 : Math.ceil(missing / this.#perMs);
  }

  /** Takes an amount if it is there and returns 0; otherwise takes nothing and returns the wait. */
  take(amount = 1): number {
    const wait = this.waitMs(amount);
    if (wait === 0) this.spend(Math.min(amount, this.#capacity));
    return wait;
  }

  /** Takes an amount whether or not it is there. What is missing has to come back first. */
  spend(amount: number): void {
    this.#tokens = this.tokens - amount;
  }
}
