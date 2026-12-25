// The generation jobs one user has at once, and the requests waiting for them.
//
// A job is shared by every request for the same product, whoever sends it (products/jobs.ts), so it
// is counted like this:
//
//   - a job takes one slot of every user who is waiting for it, however many of that user's requests
//     are. Two users waiting for one job have a slot taken each: either may be the one it goes on
//     for once the other has left;
//   - a user's slot is free again when the last of their requests for that job ends, whether it is
//     answered, fails or is aborted, even if the job goes on for somebody else;
//   - every further request is waiting: for a slot, or for a job the user has a slot for already.
//     Only so many may wait.
import {CancelledError} from '../workers/pool.ts';
import {LimitError} from './error.ts';

/** How soon to come back when requests are waiting for jobs, each of which takes up to half a second. */
const QUEUE_RETRY_MS = 1_000;

type Waiting = {
  readonly key: string;
  readonly urgent: boolean;
  readonly grant: () => void;
};

export class JobSlots {
  readonly #slots: number;
  readonly #maxWaiting: number;
  /** The jobs that hold a slot, and how many requests each has. */
  readonly #running = new Map<string, number>();
  readonly #waiting: Waiting[] = [];
  /** Requests in `#running`. */
  #holding = 0;

  constructor(slots: number, maxWaiting: number) {
    this.#slots = slots;
    this.#maxWaiting = maxWaiting;
  }

  /** Slots taken. */
  get running(): number {
    return this.#running.size;
  }

  /** Requests waiting, for a slot or for a job that has one. */
  get waiting(): number {
    return this.#waiting.length + this.#holding - this.#running.size;
  }

  /**
   * Takes a slot for a request, waiting for one if need be. The returned function gives it back.
   *
   * An urgent request is never refused and waits in front of the others. It is for work that has to
   * be finished because its request was admitted already.
   *
   * Rejects with `LimitError` when too many requests are waiting, and with `CancelledError` when the
   * signal aborts before there is a slot.
   */
  async take(key: string, signal: AbortSignal, urgent = false): Promise<() => void> {
    if (signal.aborted) throw new CancelledError('the request was aborted');
    const isRunning = this.#running.has(key);
    const isFree = !isRunning && this.#running.size < this.#slots;
    if (!isFree && !urgent && this.waiting >= this.#maxWaiting) {
      throw new LimitError('too many of your requests are waiting for generation', QUEUE_RETRY_MS);
    }
    if (isFree || isRunning) return this.#hold(key);

    return new Promise<() => void>((resolve, reject) => {
      const onAbort = (): void => {
        this.#waiting.splice(this.#waiting.indexOf(entry), 1);
        reject(new CancelledError('the request was aborted'));
      };
      const entry: Waiting = {
        key,
        urgent,
        grant: () => {
          signal.removeEventListener('abort', onAbort);
          resolve(this.#hold(key));
        },
      };
      signal.addEventListener('abort', onAbort, {once: true});
      const behind = urgent ? this.#waiting.findIndex(other => !other.urgent) : -1;
      this.#waiting.splice(behind < 0 ? this.#waiting.length : behind, 0, entry);
    });
  }

  #hold(key: string): () => void {
    this.#running.set(key, (this.#running.get(key) ?? 0) + 1);
    this.#holding++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.#holding--;
      const left = this.#running.get(key)! - 1;
      if (left > 0) {
        this.#running.set(key, left);
        return;
      }
      this.#running.delete(key);
      this.#promote();
    };
  }

  /** Gives free slots to the jobs that have waited longest, each with every request for it. */
  #promote(): void {
    while (this.#running.size < this.#slots && this.#waiting.length > 0) {
      const {key} = this.#waiting[0]!;
      const granted = this.#waiting.filter(entry => entry.key === key);
      const rest = this.#waiting.filter(entry => entry.key !== key);
      this.#waiting.splice(0, this.#waiting.length, ...rest);
      for (const entry of granted) entry.grant();
    }
  }
}
