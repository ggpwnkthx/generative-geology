// Messages exchanged between the HTTP layer, the pool and the workers.
//
// Everything a job needs travels with it, apart from the planet data every worker is given when it
// starts. A worker keeps nothing about any world, so the same job gives the same answer on any
// worker, in any order, with any cache state.
import type {
  BrickId,
  DomainRefinement,
  EditResult,
  PatchId,
  PlanetDescriptor,
  SubBasinId,
  SubBasinRefinement,
  VolumeEdits,
  VolumeOperation,
} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import type {PlanetData} from '../planets.ts';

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

/** A planet, named and described. */
export type PlanetRef = {readonly planetId: string; readonly descriptor: PlanetDescriptor};

export type Refinement = DomainRefinement | SubBasinRefinement;

/** One of the two refinement jobs, by what it refines. */
export type RefinementTarget =
  | {readonly kind: 'domain'; readonly domain: number}
  | {readonly kind: 'sub-basin'; readonly id: SubBasinId};

/** Refinements by the text of their ID. Their arrays are shared memory, so sending them copies little. */
export type RefinementList = readonly (readonly [string, Refinement])[];

/** Refines a domain, or a sub-basin of a domain that has been refined. */
export type RefineJob = {
  kind: 'refine';
  planet: PlanetRef;
  target: RefinementTarget;
  /** The refinement of the sub-basin's domain; null for a domain. */
  domain: DomainRefinement | null;
};

/** One product, generated. */
export type ProductJob = {
  kind: 'product';
  planet: PlanetRef;
  ref: ProductRef;
  /** The edits this product reads, in application order. */
  edits: VolumeEdits;
  refinements: RefinementList;
};

/** What an operation changes, given every edit made to the world before it. */
export type EditJob = {
  kind: 'edit';
  planet: PlanetRef;
  operation: VolumeOperation;
  edits: VolumeEdits;
  refinements: RefinementList;
};

/** The bricks natural cavities may open under a surface cell. */
export type CavitiesJob = {kind: 'cavities'; planet: PlanetRef; cell: PatchId};

export type JobRequest = PlaceholderChecksumJob | RefineJob | ProductJob | EditJob | CavitiesJob;

export type PlaceholderChecksumValue = {
  seedBytes: number;
  samples: number;
  /** Eight lowercase hexadecimal digits. */
  checksum: string;
};

export type ProductJobValue = {
  /** The canonical bytes of the product, compressed with gzip. */
  packed: Uint8Array;
  /** SHA-256 of the canonical bytes, as 64 lowercase hexadecimal digits. */
  contentHash: string;
};

export type JobSuccess =
  | {ok: true; kind: 'placeholder.checksum'; value: PlaceholderChecksumValue}
  | {ok: true; kind: 'refine'; value: Refinement}
  /** `used` names the refinements it read. */
  | {ok: true; kind: 'product'; value: ProductJobValue; used: readonly string[]}
  | {ok: true; kind: 'edit'; value: EditResult; used: readonly string[]}
  /** The operation cannot be applied to the world as it is. */
  | {ok: true; kind: 'refused'; reason: string}
  | {ok: true; kind: 'cavities'; value: readonly BrickId[]}
  /** The job was not done: it has to be sent again with these as well. */
  | {ok: true; kind: 'needs'; targets: readonly RefinementTarget[]};
export type JobFailure = {ok: false; error: string};
export type JobOutcome = JobSuccess | JobFailure;

/** What the pool posts to a worker: the planet data first, and jobs after that. */
export type WorkerRequest = {planets: readonly PlanetData[]} | {jobId: string; job: JobRequest};

/** What a worker posts back. */
export type WorkerResponse = {jobId: string; outcome: JobOutcome};
