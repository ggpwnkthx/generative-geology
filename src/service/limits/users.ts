// What each user is using.
//
// Users are kept apart completely: nothing here depends on, or tells, what anyone else is doing. The
// ids come from sessions, so nobody can make up a user to get a fresh allowance.
import type {EditOperation} from '@planet/protocol';
import {monotonicClock, TokenBucket, type Clock} from './bucket.ts';
import type {Limits} from './config.ts';
import {editWork} from './edits.ts';
import {LimitError} from './error.ts';
import {JobSlots} from './jobs.ts';

const HOUR_SECONDS = 60 * 60;

/** How soon to come back when something of the user's own has to finish first. */
const BUSY_RETRY_MS = 1_000;

/**
 * How soon to come back when there are too many worlds or stored bytes. Neither frees itself: the
 * user has to delete a world, or a deleted one has to be purged.
 */
const FULL_RETRY_MS = HOUR_SECONDS * 1_000;

/** Below this many users nobody is looked through for being idle. */
const MIN_SWEEP = 64;

class UserUse {
  readonly requests: TokenBucket;
  readonly editWork: TokenBucket;
  readonly egress: TokenBucket;
  readonly jobs: JobSlots;
  edits = 0;
  worldCreations = 0;

  constructor(limits: Limits, clock: Clock) {
    this.requests = new TokenBucket(limits.requestBurst, limits.requestsPerSecond, clock);
    this.editWork = new TokenBucket(limits.editWorkBurst, limits.editWorkPerSecond, clock);
    this.egress = new TokenBucket(limits.egressBurstBytes, limits.egressBytesPerHour / HOUR_SECONDS, clock);
    this.jobs = new JobSlots(limits.concurrentJobs, limits.queuedRequests);
  }

  /** True when forgetting this user changes nothing. */
  get idle(): boolean {
    return (
      this.jobs.running === 0 &&
      this.jobs.waiting === 0 &&
      this.edits === 0 &&
      this.worldCreations === 0 &&
      this.requests.full &&
      this.editWork.full &&
      this.egress.full
    );
  }
}

/** What a user has open now. All zero when nothing of theirs is under way. */
export type OpenUse = {
  readonly jobs: number;
  readonly waiting: number;
  readonly edits: number;
  readonly worldCreations: number;
};

/** Every method throws `LimitError` when the user is over the limit it is about. */
export class UserLimits {
  readonly limits: Limits;
  readonly #clock: Clock;
  readonly #users = new Map<string, UserUse>();
  #sweepAt = MIN_SWEEP;

  constructor(limits: Limits, clock: Clock = monotonicClock) {
    this.limits = limits;
    this.#clock = clock;
  }

  /** Users remembered: those using something, and some that have not been cleared away yet. */
  get size(): number {
    return this.#users.size;
  }

  open(userId: string): OpenUse {
    const use = this.#users.get(userId);
    return {
      jobs: use?.jobs.running ?? 0,
      waiting: use?.jobs.waiting ?? 0,
      edits: use?.edits ?? 0,
      worldCreations: use?.worldCreations ?? 0,
    };
  }

  /** Counts one request. */
  request(userId: string): void {
    const wait = this.#use(userId).requests.take();
    if (wait > 0) throw new LimitError('too many requests', wait);
  }

  /** Takes a slot for a generation job: see `JobSlots.take`. */
  job(userId: string, key: string, signal: AbortSignal, urgent = false): Promise<() => void> {
    return this.#use(userId).jobs.take(key, signal, urgent);
  }

  /**
   * Counts an edit until the returned function is called. An edit that was decided before, given as
   * null, makes no work.
   */
  edit(userId: string, operation: EditOperation | null): () => void {
    const use = this.#use(userId);
    if (use.edits >= this.limits.editsInFlight) {
      throw new LimitError('too many of your edits are awaiting an answer', BUSY_RETRY_MS);
    }
    const wait = operation === null ? 0 : use.editWork.take(editWork(operation));
    if (wait > 0) throw new LimitError('your edits change too much at once', wait);
    use.edits++;
    let counted = true;
    return () => {
      if (counted) use.edits--;
      counted = false;
    };
  }

  /** Creates a world, given how many the user has. */
  async createWorld<T>(userId: string, owned: () => number, create: () => T | Promise<T>): Promise<T> {
    const use = this.#use(userId);
    if (use.worldCreations >= this.limits.worldCreations) {
      throw new LimitError('a world of yours is being created already', BUSY_RETRY_MS);
    }
    // Counted after the check above, so that no creation under way is missed.
    if (owned() >= this.limits.worlds) {
      throw new LimitError(`an account has at most ${this.limits.worlds} worlds, deleted ones included`, FULL_RETRY_MS);
    }
    use.worldCreations++;
    try {
      return await create();
    } finally {
      use.worldCreations--;
    }
  }

  /** Checks that there is room for more bytes beside those the user has stored. */
  storage(storedBytes: number, moreBytes: number): void {
    if (storedBytes + moreBytes > this.limits.storedBytes) {
      throw new LimitError('your worlds hold as much as they may; delete one to go on', FULL_RETRY_MS);
    }
  }

  /**
   * Checks that something may be sent to the user.
   *
   * How much it will be is not known until it is generated, so it is enough that the budget is not
   * used up. What goes over it is owed, and has to come back before anything else is sent.
   */
  egress(userId: string): void {
    const wait = this.#use(userId).egress.waitMs(1);
    if (wait > 0) throw new LimitError('you have been sent as much as the hourly budget allows', wait);
  }

  /** Counts bytes sent to the user. */
  sent(userId: string, bytes: number): void {
    this.#use(userId).egress.spend(bytes);
  }

  /**
   * A user's use, kept until it is no different from none.
   *
   * The idle are cleared away when the number has doubled since the last time. That bounds it by
   * twice the users who are not idle, and costs each new one a constant share.
   */
  #use(userId: string): UserUse {
    const known = this.#users.get(userId);
    if (known !== undefined) return known;
    if (this.#users.size >= this.#sweepAt) {
      for (const [id, use] of this.#users) if (use.idle) this.#users.delete(id);
      this.#sweepAt = Math.max(MIN_SWEEP, this.#users.size * 2);
    }
    const use = new UserUse(this.limits, this.#clock);
    this.#users.set(userId, use);
    return use;
  }
}
