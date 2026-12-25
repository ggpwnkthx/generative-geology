// The results of the two refinement jobs, and where a caller gets them from.
//
// Both are pure functions of the planet and an ID. They are plain data, typed arrays and numbers,
// so a caller can keep them in memory, write them to disk or pass them between workers. The core
// itself keeps none: a caller that wants to reuse results says so by passing a store.
import type {SubBasinId} from '../snapshot/ids.ts';
import type {LatticeSamples} from './lattice.ts';

/**
 * How far a job's erosion and deposition move the ground its samples stand on, in metres. Around
 * the job's own samples lies a halo that neighbours compute to the same values, so either side of
 * a border gives the same bits.
 */
export type ErosionField = {readonly samples: LatticeSamples; readonly erosion: Float64Array};

export type DomainRefinement = {
  readonly domain: number;
  /** Finest first. The first is the job's own; the others are averages for coarse patches. */
  readonly fields: readonly ErosionField[];
  /** 1 for the domain's own samples, 0 for the halo. This and all below follow `fields[0].samples`. */
  readonly own: Uint8Array;
  /** The bed: ground after erosion, with hollows filled. Every sample's is above its receiver's. */
  readonly bed: Float64Array;
  /** The sample each one's water goes to; -1 at the outlet and in the halo. */
  readonly receiver: Int32Array;
  /** Water through each sample, as the number of samples it falls on, inflow from upstream included. */
  readonly flow: Float64Array;
  /** 0 along the divide, 1 well inside: how much of the domain's erosion counts. */
  readonly inside: Float64Array;
  /** The sub-basin each sample is in; -1 in the halo. */
  readonly subBasin: Int32Array;
  /** The outlet sample of every sub-basin, by its number. */
  readonly outlets: Int32Array;
};

export type SubBasinRefinement = {
  readonly id: SubBasinId;
  readonly fields: readonly ErosionField[];
  readonly own: Uint8Array;
  readonly bed: Float64Array;
  readonly receiver: Int32Array;
  readonly flow: Float64Array;
};

/** Where sampling gets refinements. Both must return exactly what the core's jobs return. */
export type Refinements = {
  readonly domain: (domain: number) => DomainRefinement;
  readonly subBasin: (id: SubBasinId) => SubBasinRefinement;
};

/** The field for quads the size of cells at `quadLevel`: the finest one they can carry. */
export function fieldForQuads(fields: readonly ErosionField[], quadLevel: number): ErosionField {
  return fields.find(field => field.samples.level <= quadLevel) ?? fields[fields.length - 1]!;
}
