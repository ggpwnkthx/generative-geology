// The product service: cache, shared jobs and the edited state a product needs.
//
// A product fetch is three steps in order: the key decides what the product is, the cache answers
// if it already holds those bytes, and otherwise one shared job generates them. The edited state
// travels with the job, because the core knows nothing about worlds and the service does the
// bookkeeping itself.
import {contentHash} from '@planet/core';
import {
  formatProductKey,
  identityOf,
  planetKey,
  worldKey,
  type JobState,
  type ProductKey,
  type ProductRef,
  type Revision,
} from '@planet/protocol';
import {editsFor} from '../edits/index.ts';
import type {EditedState} from '../edits/state.ts';
import type {EventHub} from '../events/hub.ts';
import type {WorkerPool} from '../workers/pool.ts';
import type {ProductJob} from '../workers/protocol.ts';
import type {ProductCache} from './cache.ts';
import {ProductJobs} from './jobs.ts';

/** Where the bytes of a product came from. */
export type ProductSource = 'service-cache' | 'generated';

export type ProductFetch = {
  /** The canonical key the product was served under. */
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly contentHash: string;
  readonly source: ProductSource;
  readonly queueMs: number;
  readonly generationMs: number;
  /** True when this request joined a job another request had already started. */
  readonly shared: boolean;
};

export class ProductService {
  readonly #cache: ProductCache;
  readonly #jobs: ProductJobs;

  constructor(pool: WorkerPool, cache: ProductCache, hub: EventHub) {
    this.#cache = cache;
    this.#jobs = new ProductJobs(pool, hub);
  }

  /** The bounded cache of generated products. */
  get cache(): ProductCache {
    return this.#cache;
  }

  /** The state of every job a world has an interest in. */
  jobStates(worldId: string): JobState[] {
    return this.#jobs.statesFor(worldId);
  }

  /**
   * The key a product is served under: the planet key while nothing it reads has been edited, and
   * the world key at its product revision once something has.
   */
  keyFor(state: EditedState, ref: ProductRef, revision: Revision | null): ProductKey {
    return revision === null
      ? planetKey(state.world.planetId, ref)
      : worldKey(state.world.worldId, ref, revision);
  }

  /**
   * Fetches a product, generating it if the cache does not hold it.
   *
   * The revision and the state must be of the same moment. The key says the product holds the edits
   * up to that revision, and what is generated here is kept, and shared, under that key.
   */
  async fetch(
    state: EditedState,
    ref: ProductRef,
    revision: Revision | null,
    signal?: AbortSignal,
  ): Promise<ProductFetch> {
    const key = formatProductKey(this.keyFor(state, ref, revision));
    const cached = this.#cache.get(key);
    if (cached !== undefined) {
      return {
        key,
        bytes: cached,
        contentHash: contentHash(cached),
        source: 'service-cache',
        queueMs: 0,
        generationMs: 0,
        shared: false,
      };
    }

    const job: ProductJob = {
      kind: 'product',
      ref,
      seed: state.world.descriptor.seed,
      generatorVersion: state.world.descriptor.generatorVersion,
      parameters: state.world.descriptor.parameters,
      edits: editsFor(state, identityOf(ref)),
    };
    const result = await this.#jobs.run(state.world.worldId, key, job, signal);

    // The worker reports the hash it computed. Recomputing it here means a worker that returned
    // bytes which do not hash to what it claims cannot put them into the world.
    const recomputed = contentHash(result.bytes);
    if (recomputed !== result.contentHash) {
      throw new Error(
        `the worker reported hash ${result.contentHash} for bytes that hash to ${recomputed}`,
      );
    }
    this.#cache.set(key, result.bytes);
    return {
      key,
      bytes: result.bytes,
      contentHash: recomputed,
      source: 'generated',
      queueMs: result.queueMs,
      generationMs: result.generationMs,
      shared: result.shared,
    };
  }
}
