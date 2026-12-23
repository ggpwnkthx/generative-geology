// Messages exchanged between the HTTP layer, the pool and the workers.

/**
 * The one job kind the skeleton runs. Sprint 03 replaces it with product jobs. It exists to prove
 * that a job runs in a worker, returns a result, and gives the same result for the same input
 * whatever the pool size — nothing more.
 */
export type PlaceholderChecksumJob = {
  kind: 'placeholder.checksum';
  /** Seed text; normalized by the core inside the worker. */
  seed: string;
  /** How many bytes to fold into the checksum. */
  samples: number;
};

export type JobRequest = PlaceholderChecksumJob;

export type PlaceholderChecksumValue = {
  seedBytes: number;
  samples: number;
  /** Eight lowercase hexadecimal digits. */
  checksum: string;
};

export type JobSuccess = {ok: true; kind: JobRequest['kind']; value: PlaceholderChecksumValue};
export type JobFailure = {ok: false; error: string};
export type JobOutcome = JobSuccess | JobFailure;

/** What the pool posts to a worker. */
export type WorkerRequest = {jobId: string; job: JobRequest};

/** What a worker posts back. */
export type WorkerResponse = {jobId: string; outcome: JobOutcome};
