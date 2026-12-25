// The product service: cache, shared jobs and the edited state a product needs.
//
// A product fetch is three steps in order: the key decides what the product is, the cache answers
// if it already holds those bytes, and otherwise one shared job generates them. The edited state
// travels with the job, because the core knows nothing about worlds and the service does the
// bookkeeping itself.
import type {BrickId, PatchId} from '@planet/core';
import {
  formatProductKey,
  identityOf,
  planetKey,
  refText,
  PROTOCOL_VERSION,
  worldKey,
  type JobState,
  type ProductKey,
  type ProductRef,
  type Revision,
} from '@planet/protocol';
import {editsFor, lastChange} from '../edits/index.ts';
import type {EditedState, World} from '../edits/state.ts';
import type {EventHub} from '../events/hub.ts';
import type {Generator} from '../jobs/generator.ts';
import {SharedJobs} from '../jobs/shared.ts';
import type {PlanetRef} from '../workers/protocol.ts';
import type {PackedProduct, ProductCache} from './cache.ts';

/** Where the bytes of a product came from. */
export type ProductSource = 'service-cache' | 'generated';

export type ProductFetch = PackedProduct & {
  /** The canonical key the product was served under. */
  readonly key: string;
  readonly source: ProductSource;
  readonly queueMs: number;
  readonly generationMs: number;
  /** True when this request joined a job another request had already started. */
  readonly shared: boolean;
};

export class ProductService {
  readonly #cache: ProductCache;
  readonly #generator: Generator;
  readonly #jobs: SharedJobs<PackedProduct>;

  constructor(generator: Generator, cache: ProductCache, hub: EventHub) {
    this.#cache = cache;
    this.#generator = generator;
    this.#jobs = new SharedJobs((job, worlds) => {
      for (const worldId of worlds) hub.publish(worldId, {type: 'job', protocolVersion: PROTOCOL_VERSION, worldId, job});
    });
  }

  /** The bounded cache of generated products. */
  get cache(): ProductCache {
    return this.#cache;
  }

  /** What the refinement cache holds. */
  get refinements(): Generator['cached'] {
    return this.#generator.cached;
  }

  /** Forgets every product and refinement. They are generated again, the same, when asked for. */
  clearCaches(): void {
    this.#cache.clear();
    this.#generator.clear();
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
   * What the cache keeps a product under: the last dig that changed its bytes.
   *
   * One dig gives dozens of bricks a new key because they are next to it, and changes one or a few of
   * them. This way the others are not generated again.
   */
  #contentKey(state: EditedState, ref: ProductRef): string {
    const position = lastChange(state, identityOf(ref));
    const {planetId, worldId} = state.world;
    return position === null ? `${planetId} ${refText(ref)}` : `${worldId} ${refText(ref)} ${position}`;
  }

  /** True when a product can be answered without generating anything. */
  holds(state: EditedState, ref: ProductRef): boolean {
    return this.#cache.get(this.#contentKey(state, ref)) !== undefined;
  }

  /**
   * Fetches a product, generating it if the cache does not hold it.
   *
   * The revision and the state must be of the same moment. The key says the product holds the edits
   * up to that revision, and what is generated here is kept, and shared, under that key. So the state
   * is one that later edits leave alone (`editedState`), not the live one.
   */
  async fetch(
    state: EditedState,
    ref: ProductRef,
    revision: Revision | null,
    signal?: AbortSignal,
    urgent = false,
  ): Promise<ProductFetch> {
    const key = formatProductKey(this.keyFor(state, ref, revision));
    const contentKey = this.#contentKey(state, ref);
    const cached = this.#cache.get(contentKey);
    if (cached !== undefined) {
      return {...cached, key, source: 'service-cache', queueMs: 0, generationMs: 0, shared: false};
    }

    const {world} = state;
    const {value, queueMs, runMs, shared} = await this.#jobs.run(
      key,
      work => this.#generator.product(planetOf(world), ref, editsFor(state, identityOf(ref)), {...work, urgent}),
      signal,
      world.worldId,
    );
    this.#cache.set(contentKey, value);
    return {...value, key, source: 'generated', queueMs, generationMs: runMs, shared};
  }

  /** The bricks natural cavities may open under a surface cell of a world's planet. */
  cavities(world: World, cell: PatchId, signal?: AbortSignal): Promise<readonly BrickId[]> {
    return this.#generator.cavities(planetOf(world), cell, signal === undefined ? {} : {signal});
  }
}

/** What a worker is told about a world: its planet, and nothing of whose it is. */
function planetOf({planetId, descriptor}: World): PlanetRef {
  return {planetId, descriptor};
}
