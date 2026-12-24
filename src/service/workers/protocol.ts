// Messages exchanged between the HTTP layer, the pool and the workers.
import type {ProfileParameters} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import type {ProductEdits} from '../edits/state.ts';

/**
 * The job the skeleton ran before any product existed. It proves that a job runs in a worker,
 * returns a result, and gives the same result for the same input whatever the pool size — nothing
 * more.
 */
export type PlaceholderChecksumJob = {
  kind: 'placeholder.checksum';
  /** Seed text; normalized by the core inside the worker. */
  seed: string;
  /** How many bytes to fold into the checksum. */
  samples: number;
};

/**
 * One product, generated.
 *
 * Everything a worker needs travels with the job: the reference, the planet's seed and parameters,
 * and the edited state this product reads. The worker holds no world state of its own, so the same
 * job gives the same bytes on any worker, in any order, with any cache state.
 */
export type ProductJob = {
  kind: 'product';
  ref: ProductRef;
  /** The normalized seed bytes, exactly as the descriptor holds them. */
  seed: Uint8Array;
  generatorVersion: string;
  parameters: ProfileParameters;
  /** The edits this product reads, in application order. */
  edits: ProductEdits;
};

export type JobRequest = PlaceholderChecksumJob | ProductJob;

export type PlaceholderChecksumValue = {
  seedBytes: number;
  samples: number;
  /** Eight lowercase hexadecimal digits. */
  checksum: string;
};

export type ProductJobValue = {
  /** The canonical bytes of the product. */
  bytes: Uint8Array;
  /** SHA-256 of those bytes, as 64 lowercase hexadecimal digits. */
  contentHash: string;
  /** The worker's own generation time, in milliseconds. */
  generationMs: number;
};

export type JobSuccess =
  | {ok: true; kind: 'placeholder.checksum'; value: PlaceholderChecksumValue}
  | {ok: true; kind: 'product'; value: ProductJobValue};
export type JobFailure = {ok: false; error: string};
export type JobOutcome = JobSuccess | JobFailure;

/** What the pool posts to a worker. */
export type WorkerRequest = {jobId: string; job: JobRequest};

/** What a worker posts back. */
export type WorkerResponse = {jobId: string; outcome: JobOutcome};
