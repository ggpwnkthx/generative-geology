import type {JobOutcome, JobRequest, WorkerRequest, WorkerResponse} from './protocol.ts';
import {WORKER_ENTRY} from './worker-entry.ts';

/** Thrown by `run` when the queue is full. The HTTP layer answers 503. */
export class QueueFullError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueFullError';
  }
}

type Queued = {jobId: string; job: JobRequest; resolve: (outcome: JobOutcome) => void};
type Running = {worker: Worker; resolve: (outcome: JobOutcome) => void};

/**
 * A fixed set of workers with a bounded queue in front of them. A job runs on whichever worker is
 * free, so results must never depend on which one that was; the pool never reorders jobs.
 */
export class WorkerPool {
  readonly size: number;
  readonly maxQueue: number;

  readonly #idle: Worker[] = [];
  readonly #queue: Queued[] = [];
  readonly #running = new Map<string, Running>();
  #nextJobId = 0;
  #closed = false;

  constructor(size: number, maxQueue: number) {
    if (!Number.isInteger(size) || size < 1) throw new Error(`pool size must be a positive integer, got ${size}`);
    if (!Number.isInteger(maxQueue) || maxQueue < 0) {
      throw new Error(`queue bound must be a non-negative integer, got ${maxQueue}`);
    }
    this.size = size;
    this.maxQueue = maxQueue;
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

  /** Resolves with the job's outcome, or rejects with `QueueFullError` when the queue is full. */
  run(job: JobRequest): Promise<JobOutcome> {
    if (this.#closed) return Promise.reject(new Error('worker pool is closed'));
    if (this.#idle.length === 0 && this.#queue.length >= this.maxQueue) {
      return Promise.reject(
        new QueueFullError(`queue is full: ${this.size} workers busy, ${this.maxQueue} waiting`),
      );
    }
    return new Promise<JobOutcome>(resolve => {
      const jobId = `job-${++this.#nextJobId}`;
      this.#queue.push({jobId, job, resolve});
      this.#dispatch();
    });
  }

  /** Stops every worker. Queued and running jobs end with a failure outcome rather than hanging. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const workers = new Set<Worker>(this.#idle);
    for (const {worker, resolve} of this.#running.values()) {
      workers.add(worker);
      resolve({ok: false, error: 'worker pool closed'});
    }
    for (const {resolve} of this.#queue) resolve({ok: false, error: 'worker pool closed'});
    this.#idle.length = 0;
    this.#queue.length = 0;
    this.#running.clear();
    await Promise.all([...workers].map(worker => worker.terminate()));
  }

  #dispatch(): void {
    while (this.#idle.length > 0 && this.#queue.length > 0) {
      const worker = this.#idle.pop()!;
      const item = this.#queue.shift()!;
      this.#running.set(item.jobId, {worker, resolve: item.resolve});
      const message: WorkerRequest = {jobId: item.jobId, job: item.job};
      worker.postMessage(message);
    }
  }

  #spawn(): Worker {
    const worker = new Worker(WORKER_ENTRY, {type: 'module'});
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.#onMessage(worker, event.data);
    worker.onerror = event => this.#onWorkerLost(worker, event.message ?? 'worker error');
    return worker;
  }

  #onMessage(worker: Worker, response: WorkerResponse): void {
    const running = this.#running.get(response.jobId);
    if (running === undefined) return; // The pool was closed while the job ran.
    this.#running.delete(response.jobId);
    this.#idle.push(worker);
    running.resolve(response.outcome);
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
      running.resolve({ok: false, error: reason});
    }
    const index = this.#idle.indexOf(worker);
    if (index >= 0) this.#idle.splice(index, 1);
    void worker.terminate();
    this.#idle.push(this.#spawn());
    this.#dispatch();
  }
}
