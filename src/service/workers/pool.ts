import type {PlanetData} from '../planets.ts';
import type {JobOutcome, JobRequest, WorkerRequest, WorkerResponse} from './protocol.ts';
import {WORKER_ENTRY} from './worker-entry.ts';

/** Thrown by `run` when the queue is full. The HTTP layer answers 503. */
export class QueueFullError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueFullError';
  }
}

/**
 * Thrown when a caller's interest in a job is aborted.
 *
 * BUILD_PLAN.md, "Service protocol": aborting a request cancels its interest, and the job stops
 * only when no request needs it. A queued job leaves the queue; a job a worker has already started
 * cannot be stopped mid-flight in this sprint, so its result is dropped instead. Cancelling work
 * inside a worker is sprint 12's.
 */
export class CancelledError extends Error {
  constructor(message = 'the job was cancelled') {
    super(message);
    this.name = 'CancelledError';
  }
}

export type RunOptions = {
  /** Aborts this caller's interest in the job. */
  readonly signal?: AbortSignal;
  /** Called when a worker starts the job, which is where the queue wait ends. */
  readonly onStart?: () => void;
  /**
   * Goes in front of the jobs that are not, and is never refused because the queue is full. It is for
   * work that something already admitted waits for.
   */
  readonly urgent?: boolean;
};

type Queued = {
  jobId: string;
  job: JobRequest;
  resolve: (outcome: JobOutcome) => void;
  reject: (error: Error) => void;
  onStart: (() => void) | undefined;
  urgent: boolean;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
};

type Running = {
  worker: Worker;
  resolve: (outcome: JobOutcome) => void;
  reject: (error: Error) => void;
  cancelled: boolean;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
};

/**
 * A fixed set of workers with a bounded queue in front of them. A job runs on whichever worker is
 * free, so results must never depend on which one that was. Jobs start in the order they came, the
 * urgent ones before the others.
 */
export class WorkerPool {
  readonly size: number;
  readonly maxQueue: number;

  readonly #planets: readonly PlanetData[];
  readonly #idle: Worker[] = [];
  readonly #queue: Queued[] = [];
  readonly #running = new Map<string, Running>();
  #nextJobId = 0;
  #closed = false;

  /** The planet data is what the workers can open planets from; without it they can generate none. */
  constructor(size: number, maxQueue: number, planets: readonly PlanetData[] = []) {
    if (!Number.isInteger(size) || size < 1) throw new Error(`pool size must be a positive integer, got ${size}`);
    if (!Number.isInteger(maxQueue) || maxQueue < 0) {
      throw new Error(`queue bound must be a non-negative integer, got ${maxQueue}`);
    }
    this.size = size;
    this.maxQueue = maxQueue;
    this.#planets = planets;
    for (let i = 0; i < size; i++) this.#idle.push(this.#spawn());
  }

  /** Jobs waiting for a free worker. */
  get queueDepth(): number {
    return this.#queue.length;
  }

  /** Jobs a worker is running right now. */
  get busy(): number {
    return this.#running.size;
  }

  /**
   * Runs a job.
   *
   * Resolves with the job's outcome, or rejects with `QueueFullError` when the queue is full and
   * with `CancelledError` when the caller's signal aborts.
   */
  run(job: JobRequest, options: RunOptions = {}): Promise<JobOutcome> {
    if (this.#closed) return Promise.reject(new Error('worker pool is closed'));
    const {signal, urgent = false} = options;
    if (signal?.aborted === true) return Promise.reject(new CancelledError());
    if (!urgent && this.#idle.length === 0 && this.#queue.length >= this.maxQueue) {
      return Promise.reject(
        new QueueFullError(`queue is full: ${this.size} workers busy, ${this.maxQueue} waiting`),
      );
    }
    return new Promise<JobOutcome>((resolve, reject) => {
      const jobId = `job-${++this.#nextJobId}`;
      const item: Queued = {jobId, job, resolve, reject, onStart: options.onStart, urgent, signal, onAbort: undefined};
      if (signal !== undefined) {
        const onAbort = (): void => {
          const index = this.#queue.indexOf(item);
          if (index >= 0) {
            this.#queue.splice(index, 1);
            reject(new CancelledError());
            return;
          }
          const running = this.#running.get(jobId);
          if (running !== undefined) running.cancelled = true;
        };
        item.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, {once: true});
      }
      const behind = urgent ? this.#queue.findIndex(other => !other.urgent) : -1;
      this.#queue.splice(behind < 0 ? this.#queue.length : behind, 0, item);
      this.#dispatch();
    });
  }

  /** Stops every worker. Queued and running jobs end with a failure outcome rather than hanging. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const workers = new Set<Worker>(this.#idle);
    for (const running of this.#running.values()) {
      workers.add(running.worker);
      this.#detach(running);
      running.resolve({ok: false, error: 'worker pool closed'});
    }
    for (const item of this.#queue) {
      this.#detach(item);
      item.resolve({ok: false, error: 'worker pool closed'});
    }
    this.#idle.length = 0;
    this.#queue.length = 0;
    this.#running.clear();
    await Promise.all([...workers].map(worker => worker.terminate()));
  }

  #detach(entry: {signal: AbortSignal | undefined; onAbort: (() => void) | undefined}): void {
    if (entry.signal !== undefined && entry.onAbort !== undefined) {
      entry.signal.removeEventListener('abort', entry.onAbort);
    }
  }

  #dispatch(): void {
    while (this.#idle.length > 0 && this.#queue.length > 0) {
      const item = this.#queue.shift()!;
      if (item.signal?.aborted === true) {
        this.#detach(item);
        item.reject(new CancelledError());
        continue;
      }
      const worker = this.#idle.pop()!;
      this.#running.set(item.jobId, {
        worker,
        resolve: item.resolve,
        reject: item.reject,
        cancelled: false,
        signal: item.signal,
        onAbort: item.onAbort,
      });
      item.onStart?.();
      const message: WorkerRequest = {jobId: item.jobId, job: item.job};
      worker.postMessage(message);
    }
  }

  #spawn(): Worker {
    const worker = new Worker(WORKER_ENTRY, {type: 'module'});
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.#onMessage(worker, event.data);
    worker.onerror = event => this.#onWorkerLost(worker, event.message ?? 'worker error');
    const start: WorkerRequest = {planets: this.#planets};
    worker.postMessage(start);
    return worker;
  }

  #onMessage(worker: Worker, response: WorkerResponse): void {
    const running = this.#running.get(response.jobId);
    if (running === undefined) return; // The pool was closed while the job ran.
    this.#running.delete(response.jobId);
    this.#idle.push(worker);
    this.#detach(running);
    if (running.cancelled) running.reject(new CancelledError());
    else running.resolve(response.outcome);
    this.#dispatch();
  }

  /**
   * A worker that fails takes its job down with it. The job is answered with a failure and a
   * replacement worker takes its place, so the pool keeps its size. Handling a worker that dies
   * silently, and cancelling jobs nobody is waiting for, is sprint 12 work.
   */
  #onWorkerLost(worker: Worker, reason: string): void {
    if (this.#closed) return;
    for (const [jobId, running] of this.#running) {
      if (running.worker !== worker) continue;
      this.#running.delete(jobId);
      this.#detach(running);
      if (running.cancelled) running.reject(new CancelledError());
      else running.resolve({ok: false, error: reason});
    }
    const index = this.#idle.indexOf(worker);
    if (index >= 0) this.#idle.splice(index, 1);
    void worker.terminate();
    this.#idle.push(this.#spawn());
    this.#dispatch();
  }
}
