// Generation as the rest of the service sees it: jobs in the worker pool, with their refinements.
//
// Refinements are shared by every product and edit of a planet, whichever world it is for. They are
// kept here up to a number of bytes and sent along with each job. A job that needs one that is not
// there comes back saying so; the missing ones are made, at the same time where possible and once
// for everybody who waits, and the job is sent again.
import {
  domainIdToString,
  subBasinIdToString,
  type BrickId,
  type DomainRefinement,
  type EditResult,
  type PatchId,
  type VolumeEdits,
  type VolumeOperation,
} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import type {RunOptions, WorkerPool} from '../workers/pool.ts';
import type {
  EditJob,
  JobRequest,
  JobSuccess,
  PlanetRef,
  ProductJob,
  ProductJobValue,
  Refinement,
  RefinementTarget,
} from '../workers/protocol.ts';
import {BoundedMap} from './bounded.ts';
import {arrayBytes} from './shared-memory.ts';
import {SharedJobs} from './shared.ts';

/** How many bytes of refinements are kept by default: about 45 sub-basins of 5.6 MB. */
export const DEFAULT_REFINEMENT_BYTES = 256 * 1024 * 1024;

/** What applying an operation came to. */
export type AppliedOperation =
  | {readonly ok: true; readonly result: EditResult}
  /** The world as it is does not allow it. */
  | {readonly ok: false; readonly reason: string};

const nameOf = (target: RefinementTarget): string =>
  target.kind === 'domain' ? domainIdToString(target.domain) : subBasinIdToString(target.id);

export class Generator {
  readonly #pool: WorkerPool;
  /** By planetId and the text of the refinement's ID. */
  readonly #refinements: BoundedMap<{readonly planetId: string; readonly name: string; readonly refinement: Refinement}>;
  readonly #refining = new SharedJobs<Refinement>();

  constructor(pool: WorkerPool, refinementBytes: number = DEFAULT_REFINEMENT_BYTES) {
    this.#pool = pool;
    this.#refinements = new BoundedMap(refinementBytes, ({refinement}) => arrayBytes(refinement));
  }

  /** What the refinement cache holds. */
  get cached(): {readonly entries: number; readonly bytes: number} {
    return {entries: this.#refinements.size, bytes: this.#refinements.weight};
  }

  /** Forgets every refinement. They are made again, the same, when something needs them. */
  clear(): void {
    this.#refinements.clear();
  }

  async product(planet: PlanetRef, ref: ProductRef, edits: VolumeEdits, options: RunOptions = {}): Promise<ProductJobValue> {
    const outcome = await this.#withRefinements(planet, {kind: 'product', planet, ref, edits}, options);
    if (outcome.kind !== 'product') throw new Error(`a product job answered with "${outcome.kind}"`);
    return outcome.value;
  }

  /**
   * Works out what an operation changes. `edits` are all those of the world.
   *
   * It goes in front of the products that are waiting, and is never refused for want of room: a
   * world applies one edit at a time, so there are never more than there are worlds in use.
   */
  async edit(planet: PlanetRef, operation: VolumeOperation, edits: VolumeEdits): Promise<AppliedOperation> {
    const outcome = await this.#withRefinements(planet, {kind: 'edit', planet, operation, edits}, {urgent: true});
    if (outcome.kind === 'refused') return {ok: false, reason: outcome.reason};
    if (outcome.kind !== 'edit') throw new Error(`an edit job answered with "${outcome.kind}"`);
    return {ok: true, result: outcome.value};
  }

  /** The bricks natural cavities may open under a surface cell. */
  async cavities(planet: PlanetRef, cell: PatchId, options: RunOptions = {}): Promise<readonly BrickId[]> {
    const outcome = await this.#run({kind: 'cavities', planet, cell}, options);
    if (outcome.kind !== 'cavities') throw new Error(`a cavities job answered with "${outcome.kind}"`);
    return outcome.value;
  }

  async #run(job: JobRequest, options: RunOptions): Promise<JobSuccess> {
    const outcome = await this.#pool.run(job, options);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome;
  }

  async #withRefinements(
    planet: PlanetRef,
    job: Omit<ProductJob, 'refinements'> | Omit<EditJob, 'refinements'>,
    options: RunOptions,
  ): Promise<JobSuccess> {
    // Kept for as long as the job needs them, whatever the cache forgets meanwhile.
    const own = new Map<string, Refinement>();
    for (let again = false; ; again = true) {
      const refinements = [...new Map([...this.#cachedFor(planet.planetId), ...own])];
      // Once admitted it is not turned away, and it does not go to the back of the queue again.
      const outcome = await this.#run({...job, refinements}, again ? {...options, urgent: true} : options);
      if (outcome.kind !== 'needs') {
        // What was read counts as used, so the cache forgets something else first.
        if ('used' in outcome) for (const name of outcome.used) this.#refinements.get(`${planet.planetId} ${name}`);
        return outcome;
      }
      const missing = outcome.targets.filter(target => !own.has(nameOf(target)));
      if (missing.length === 0) throw new Error('a job asked again for what it was given');
      await Promise.all(
        missing.map(async target => own.set(nameOf(target), await this.#refine(planet, target, options.signal))),
      );
    }
  }

  #cachedFor(planetId: string): [string, Refinement][] {
    const found: [string, Refinement][] = [];
    for (const [, entry] of this.#refinements.entries()) {
      if (entry.planetId === planetId) found.push([entry.name, entry.refinement]);
    }
    return found;
  }

  async #refine(planet: PlanetRef, target: RefinementTarget, signal: AbortSignal | undefined): Promise<Refinement> {
    const name = nameOf(target);
    const key = `${planet.planetId} ${name}`;
    const known = this.#refinements.get(key);
    if (known !== undefined) return known.refinement;
    const {value} = await this.#refining.run(
      key,
      async work => {
        const domain =
          target.kind === 'domain'
            ? null
            : ((await this.#refine(planet, {kind: 'domain', domain: target.id.domain}, work.signal)) as DomainRefinement);
        const outcome = await this.#run({kind: 'refine', planet, target, domain}, {...work, urgent: true});
        if (outcome.kind !== 'refine') throw new Error(`a refinement job answered with "${outcome.kind}"`);
        this.#refinements.set(key, {planetId: planet.planetId, name, refinement: outcome.value});
        return outcome.value;
      },
      signal,
    );
    return value;
  }
}
