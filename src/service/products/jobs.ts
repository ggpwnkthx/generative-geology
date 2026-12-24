// Shared jobs: identical product requests generate once.
//
// BUILD_PLAN.md, "Service protocol": identical requests share one job, and aborting a request
// cancels its interest — the job stops only when no request needs it. This registry is that rule:
// one entry per product key, an interest count, and a cancellation that fires when the count falls
// to zero.
//
// A job is keyed by the product key alone, so two worlds on the same planet share the generation of
// an unedited product, exactly as they share its cache entry. Every world with an interest in a job
// is told about its state, and no other world is.
import {PROTOCOL_VERSION, type JobState, type JobStateName} from '@planet/protocol';
import type {EventHub} from '../events/hub.ts';
import {CancelledError, type WorkerPool} from '../workers/pool.ts';
import type {ProductJob} from '../workers/protocol.ts';

/** What a finished job produced, with the timings the service reports. */
export type JobValue = {
  readonly bytes: Uint8Array;
  readonly contentHash: string;
  /** From the request to a worker starting the job. */
  readonly queueMs: number;
  /** The worker's own generation time. */
  readonly generationMs: number;
};

/** What one caller gets from a job. */
export type ProductResult = JobValue & {
  /** True when this request joined a job another request had already started. */
  readonly shared: boolean;
};

class JobEntry {
  readonly key: string;
  readonly controller: AbortController;
  readonly submittedAt: number;
  /** The worlds with an interest in this job, which are the ones told about its state. */
  readonly worlds = new Set<string>();
  state: JobStateName = 'queued';
  interest = 0;
  startedAt: number | null = null;
  /** Set as soon as the pool has accepted the job, before any caller can join it. */
  promise!: Promise<JobValue>;

  constructor(key: string, controller: AbortController, submittedAt: number) {
    this.key = key;
    this.controller = controller;
    this.submittedAt = submittedAt;
  }
}

export class ProductJobs {
  readonly #pool: WorkerPool;
  readonly #hub: EventHub;
  readonly #clock: () => number;
  readonly #entries = new Map<string, JobEntry>();

  constructor(pool: WorkerPool, hub: EventHub, clock: () => number = () => performance.now()) {
    this.#pool = pool;
    this.#hub = hub;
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
  run(worldId: string, key: string, job: ProductJob, signal: AbortSignal | undefined): Promise<ProductResult> {
    if (signal?.aborted === true) return Promise.reject(new CancelledError('the request was aborted'));

    let entry = this.#entries.get(key);
    const shared = entry !== undefined;
    if (entry === undefined) {
      entry = this.#start(worldId, key, job);
      this.#entries.set(key, entry);
    }
    const joined = entry;
    joined.interest++;
    joined.worlds.add(worldId);
    this.#publish(joined);

    return new Promise<ProductResult>((resolve, reject) => {
      const onAbort = (): void => {
        joined.interest--;
        // A job that has already finished needs no cancelling, and must not be reported as cancelled.
        if (joined.interest <= 0 && this.#entries.get(joined.key) === joined) this.#cancel(joined);
        else this.#publish(joined);
        reject(new CancelledError('the request was aborted'));
      };
      if (signal !== undefined) signal.addEventListener('abort', onAbort, {once: true});
      joined.promise.then(
        value => {
          if (signal !== undefined) signal.removeEventListener('abort', onAbort);
          resolve({...value, shared});
        },
        error => {
          if (signal !== undefined) signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  #start(worldId: string, key: string, job: ProductJob): JobEntry {
    const controller = new AbortController();
    const submittedAt = this.#clock();
    const entry = new JobEntry(key, controller, submittedAt);
    entry.worlds.add(worldId);
    entry.promise = this.#pool
      .run(job, {
        signal: controller.signal,
        onStart: () => {
          entry.startedAt = this.#clock();
          entry.state = 'running';
          this.#publish(entry);
        },
      })
      .then(
        outcome => {
          const finishedAt = this.#clock();
          this.#retire(entry);
          if (!outcome.ok) {
            entry.state = 'failed';
            this.#publish(entry);
            throw new Error(outcome.error);
          }
          if (outcome.kind !== 'product') throw new Error('a product job answered with another kind of result');
          entry.state = 'done';
          this.#publish(entry);
          return {
            bytes: outcome.value.bytes,
            contentHash: outcome.value.contentHash,
            queueMs: (entry.startedAt ?? finishedAt) - submittedAt,
            generationMs: outcome.value.generationMs,
          };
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

  #retire(entry: JobEntry): void {
    if (this.#entries.get(entry.key) === entry) this.#entries.delete(entry.key);
  }

  #cancel(entry: JobEntry): void {
    this.#retire(entry);
    entry.state = 'cancelled';
    entry.controller.abort();
    this.#publish(entry);
  }

  #publish(entry: JobEntry): void {
    const job: JobState = {key: entry.key, state: entry.state, interest: entry.interest};
    for (const worldId of entry.worlds) {
      this.#hub.publish(worldId, {type: 'job', protocolVersion: PROTOCOL_VERSION, worldId, job});
    }
  }
}
