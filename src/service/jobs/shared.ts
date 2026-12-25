// Shared jobs: identical requests are worked on once.
//
// BUILD_PLAN.md, "Service protocol": identical requests share one job, and aborting a request
// cancels its interest — the job stops only when no request needs it. This registry is that rule:
// one entry per key, an interest count, and a cancellation that fires when the count falls to zero.
//
// Products are keyed by their product key alone, so two worlds on the same planet share the
// generation of an unedited product, exactly as they share its cache entry. Every world with an
// interest in a job is told about its state, and no other world is.
import type {JobState, JobStateName} from '@planet/protocol';
import {CancelledError} from '../workers/pool.ts';

/** What is run for a key: `onStart` is to be called when a worker begins. */
export type SharedWork<T> = (options: {readonly signal: AbortSignal; readonly onStart: () => void}) => Promise<T>;

/** What one caller gets from a job. */
export type SharedResult<T> = {
  readonly value: T;
  /** From the request to a worker starting the job. */
  readonly queueMs: number;
  /** From there to the result, refinements that had to be made first included. */
  readonly runMs: number;
  /** True when this request joined a job another request had already started. */
  readonly shared: boolean;
};

/** Told about every change of a job, with the worlds that have an interest in it. */
export type JobListener = (job: JobState, worlds: ReadonlySet<string>) => void;

class Entry<T> {
  readonly key: string;
  readonly controller = new AbortController();
  readonly submittedAt: number;
  /** The worlds with an interest in this job, which are the ones told about its state. */
  readonly worlds = new Set<string>();
  state: JobStateName = 'queued';
  interest = 0;
  startedAt: number | null = null;
  /** Set as soon as the work has begun, before any caller can join it. */
  promise!: Promise<Omit<SharedResult<T>, 'shared'>>;

  constructor(key: string, submittedAt: number) {
    this.key = key;
    this.submittedAt = submittedAt;
  }
}

export class SharedJobs<T> {
  readonly #listener: JobListener;
  readonly #clock: () => number;
  readonly #entries = new Map<string, Entry<T>>();

  constructor(listener: JobListener = () => undefined, clock: () => number = () => performance.now()) {
    this.#listener = listener;
    this.#clock = clock;
  }

  /** Jobs currently queued or running. */
  get size(): number {
    return this.#entries.size;
  }

  /** The state of every job a world has an interest in, for a stream's opening snapshot. */
  statesFor(worldId: string): JobState[] {
    const states: JobState[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.worlds.has(worldId)) states.push({key: entry.key, state: entry.state, interest: entry.interest});
    }
    return states;
  }

  /**
   * Runs a job for one caller, or joins the one already running for this key.
   *
   * Rejects with `CancelledError` when the caller's signal aborts, and with whatever the job
   * failed with when it fails.
   */
  run(key: string, work: SharedWork<T>, signal?: AbortSignal, worldId?: string): Promise<SharedResult<T>> {
    if (signal?.aborted === true) return Promise.reject(new CancelledError('the request was aborted'));

    let entry = this.#entries.get(key);
    const shared = entry !== undefined;
    if (entry === undefined) {
      entry = this.#start(key, work, worldId);
      this.#entries.set(key, entry);
    }
    const joined = entry;
    joined.interest++;
    if (worldId !== undefined) joined.worlds.add(worldId);
    this.#publish(joined);

    return new Promise<SharedResult<T>>((resolve, reject) => {
      const onAbort = (): void => {
        joined.interest--;
        // A job that has already finished needs no cancelling, and must not be reported as cancelled.
        if (joined.interest <= 0 && this.#entries.get(joined.key) === joined) this.#cancel(joined);
        else this.#publish(joined);
        reject(new CancelledError('the request was aborted'));
      };
      signal?.addEventListener('abort', onAbort, {once: true});
      joined.promise.then(
        result => {
          signal?.removeEventListener('abort', onAbort);
          resolve({...result, shared});
        },
        error => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  #start(key: string, work: SharedWork<T>, worldId: string | undefined): Entry<T> {
    const entry = new Entry<T>(key, this.#clock());
    if (worldId !== undefined) entry.worlds.add(worldId);
    const onStart = (): void => {
      if (entry.startedAt !== null) return;
      entry.startedAt = this.#clock();
      entry.state = 'running';
      this.#publish(entry);
    };
    entry.promise = work({signal: entry.controller.signal, onStart}).then(
      value => {
        const finishedAt = this.#clock();
        this.#retire(entry);
        entry.state = 'done';
        this.#publish(entry);
        const startedAt = entry.startedAt ?? finishedAt;
        return {value, queueMs: startedAt - entry.submittedAt, runMs: finishedAt - startedAt};
      },
      error => {
        this.#retire(entry);
        if (entry.state !== 'cancelled') {
          entry.state = 'failed';
          this.#publish(entry);
        }
        throw error;
      },
    );
    return entry;
  }

  #retire(entry: Entry<T>): void {
    if (this.#entries.get(entry.key) === entry) this.#entries.delete(entry.key);
  }

  #cancel(entry: Entry<T>): void {
    this.#retire(entry);
    entry.state = 'cancelled';
    entry.controller.abort();
    this.#publish(entry);
  }

  #publish({key, state, interest, worlds}: Entry<T>): void {
    this.#listener({key, state, interest}, worlds);
  }
}
