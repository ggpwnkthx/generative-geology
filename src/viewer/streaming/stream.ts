// Streaming at a fixed level: everything around a place, fetched once, and kept current as it is dug.
//
// The plan (plan.ts) says which patches there are. The bricks are the ones the service names, where a
// natural cavity may be, and the ones the index lists as edited; no other brick holds anything the
// patches do not show. This module decides what to ask for and when. It draws nothing, and like the
// rest of the viewer it generates nothing.
//
// A dig gives new keys to products whose bytes it did not change, and the answer to an edit carries
// what it rebuilt. So a product is asked for again only when its key has changed, the answer did not
// say its bytes are the same, and no answer that may still bring it is on its way.
import {
  brickCenter,
  brickIdToString,
  BRICK_CHANNELS,
  cellAncestor,
  cellAt,
  PATCH_CHANNELS,
  patchIdToString,
  type BrickId,
  type BrickProduct,
  type PatchProduct,
  type ProfileParameters,
  type Vec3,
} from '@planet/core';
import type {ProductClient, ProductResult} from '@planet/client';
import type {EditResponse, ProductRef} from '@planet/protocol';
import {planAround, type PlannedPatch, type StreamingPlan} from './plan.ts';

/** Requests on their way at once: what a browser opens to one HTTP/1.1 origin, less the event stream. */
const REQUESTS_AT_ONCE = 5;

/** Tries for one product before it is given up, and the wait between them. */
const TRIES = 4;
const RETRY_MS = 1_000;

/** The level of the surface cells whose cavities are asked for: about 2 km. */
const CAVITY_LEVEL = 12;

export type LoadedPatch = {readonly planned: PlannedPatch; readonly product: PatchProduct; readonly result: ProductResult};
export type LoadedBrick = {readonly id: BrickId; readonly product: BrickProduct; readonly result: ProductResult};

/** A product on the list, and the state of it. */
type Wanted = {
  readonly ref: ProductRef;
  /** What is drawn now, if anything has arrived, and the key it is current under. */
  loaded: ProductResult | null;
  key: string | null;
  asking: AbortController | null;
  /** The key it was given up under. Under another one it is asked for again. */
  failed: string | null;
};

export type StreamStatus = {
  readonly patches: {readonly loaded: number; readonly wanted: number};
  readonly bricks: {readonly loaded: number; readonly wanted: number};
  readonly failed: number;
};

export type FixedLevelStreamOptions = {
  readonly client: ProductClient;
  readonly parameters: ProfileParameters;
  /** The fixed level the ground around the place is drawn at. */
  readonly level: number;
  /** True while edits of this page await an answer, which may bring what would be asked for. */
  readonly answersDue?: (() => boolean) | undefined;
};

export class FixedLevelStream {
  readonly #client: ProductClient;
  readonly #parameters: ProfileParameters;
  readonly #level: number;
  readonly #answersDue: () => boolean;
  #plan: StreamingPlan;
  readonly #patches = new Map<string, Wanted>();
  readonly #bricks = new Map<string, Wanted>();
  /** Asked once per cell: they are the planet's, and no edit changes them. */
  readonly #cavities = new Map<string, readonly BrickId[]>();
  readonly #cavitiesAsked = new Set<string>();
  /** The content hashes that answers to edits gave, by key. */
  readonly #answered = new Map<string, string>();
  #requests = 0;
  #version = 0;
  #closed = false;

  constructor(options: FixedLevelStreamOptions, place: Vec3) {
    this.#client = options.client;
    this.#parameters = options.parameters;
    this.#level = options.level;
    this.#answersDue = options.answersDue ?? (() => false);
    this.#plan = planAround(place, options.level, options.parameters);
    this.moveTo(place);
  }

  get plan(): StreamingPlan {
    return this.#plan;
  }

  /** Rises whenever something that is drawn may have changed. */
  get version(): number {
    return this.#version;
  }

  /** Bricks show only under the finest patches: under a coarser one the ground is not where they are. */
  get showsBricks(): boolean {
    return this.#level === this.#parameters.finestPatchLevel;
  }

  /** Streams what is around another place, and stops asking for what no longer is. */
  moveTo(place: Vec3): void {
    this.#plan = planAround(place, this.#level, this.#parameters);
    for (const [name, wanted] of this.#patches) {
      if (this.#plan.patches.has(name)) continue;
      wanted.asking?.abort();
      this.#patches.delete(name);
    }
    for (const [name, {id}] of this.#plan.patches) {
      if (!this.#patches.has(name)) this.#patches.set(name, wantedOf({type: 'patch', id, channels: PATCH_CHANNELS}));
    }
    this.#version++;
    this.refresh();
  }

  /** Looks again at what is wanted and what is current. Call it whenever the client's index has changed. */
  refresh(): void {
    if (this.#closed) return;
    this.#listBricks();
    this.#pump();
  }

  /** Takes note of an answer to an edit, after the client has: see the top of this file. */
  takeAnswer(response: EditResponse): void {
    for (const {key, contentHash} of response.rebuiltProducts) this.#answered.set(key, contentHash);
    this.refresh();
  }

  patch(name: string): LoadedPatch | undefined {
    const result = this.#patches.get(name)?.loaded;
    const planned = this.#plan.patches.get(name);
    if (result?.product.type !== 'patch' || planned === undefined) return undefined;
    return {planned, product: result.product, result};
  }

  brick(name: string): LoadedBrick | undefined {
    const result = this.#bricks.get(name)?.loaded;
    return result?.product.type === 'brick' ? {id: result.product.id, product: result.product, result} : undefined;
  }

  /** True for a product that is wanted and has not come: what depends on it had better wait. */
  isComing(type: 'patch' | 'brick', name: string): boolean {
    const wanted = (type === 'patch' ? this.#patches : this.#bricks).get(name);
    return wanted !== undefined && wanted.loaded === null && wanted.failed === null;
  }

  /** Every patch that has arrived, coarsest first. */
  get loadedPatches(): LoadedPatch[] {
    return [...this.#plan.patches.keys()].flatMap(name => this.patch(name) ?? []);
  }

  get loadedBricks(): LoadedBrick[] {
    return [...this.#bricks.keys()].flatMap(name => this.brick(name) ?? []);
  }

  get status(): StreamStatus {
    const count = (list: ReadonlyMap<string, Wanted>) => ({
      loaded: [...list.values()].filter(({loaded}) => loaded !== null).length,
      wanted: list.size,
    });
    const all = [...this.#patches.values(), ...this.#bricks.values()];
    return {patches: count(this.#patches), bricks: count(this.#bricks), failed: all.filter(({failed}) => failed !== null).length};
  }

  /** True when everything wanted is here and current, or was given up. */
  get settled(): boolean {
    const {level} = this.#plan;
    const cells = this.showsBricks ? this.#cavityCells(level) : [];
    return (
      cells.every(([name]) => this.#cavities.has(name)) &&
      [...this.#patches.values(), ...this.#bricks.values()].every(wanted => !this.#isStale(wanted) || wanted.failed === this.#client.keyFor(wanted.ref))
    );
  }

  /** Stops asking. */
  close(): void {
    this.#closed = true;
    for (const {asking} of [...this.#patches.values(), ...this.#bricks.values()]) asking?.abort();
  }

  #isStale(wanted: Wanted): boolean {
    return wanted.key !== this.#client.keyFor(wanted.ref);
  }

  /** The cells whose cavities concern the patches of the fixed level. */
  #cavityCells(level: number): (readonly [string, Parameters<ProductClient['cavityBricks']>[0]])[] {
    const cells = [...this.#plan.patches.values()]
      .filter(({id}) => id.level === level)
      .map(({id}) => cellAncestor(id, Math.min(CAVITY_LEVEL, level)));
    return [...new Map(cells.map(id => [patchIdToString(id), id])).entries()];
  }

  #listBricks(): void {
    if (!this.showsBricks) return;
    const cells = this.#cavityCells(this.#level);
    for (const [name, cell] of cells) {
      if (this.#cavitiesAsked.has(name)) continue;
      this.#cavitiesAsked.add(name);
      void this.#persist(() => this.#client.cavityBricks(cell)).then(
        bricks => {
          this.#cavities.set(name, bricks);
          this.refresh();
        },
        error => {
          this.#cavities.set(name, []);
          console.warn(`the caves under ${name} are not drawn: ${(error as Error).message}`);
        },
      );
    }
    const natural = cells.flatMap(([name]) => this.#cavities.get(name) ?? []);
    const listed = [...natural, ...this.#client.editedBricks.map(({brick}) => brick)];
    const near = new Map(
      listed
        .filter(id => this.#plan.patches.has(patchIdToString(cellAt(brickCenter(id, this.#parameters), this.#level))))
        .map(id => [brickIdToString(id), id]),
    );
    for (const [name, wanted] of this.#bricks) {
      if (near.has(name)) continue;
      wanted.asking?.abort();
      this.#bricks.delete(name);
      this.#version++;
    }
    for (const [name, id] of near) {
      if (!this.#bricks.has(name)) this.#bricks.set(name, wantedOf({type: 'brick', id, channels: BRICK_CHANNELS}));
    }
  }

  /** Asks for what is missing, coarse patches first and bricks last, a few at a time. */
  #pump(): void {
    if (this.#closed) return;
    const due = this.#answersDue();
    for (const wanted of [...this.#patches.values(), ...this.#bricks.values()]) {
      const key = this.#client.keyFor(wanted.ref);
      if (wanted.asking !== null || wanted.key === key || wanted.failed === key) continue;
      const answered = this.#answered.get(key);
      if (answered !== undefined && answered === wanted.loaded?.contentHash) {
        // Another key for the same bytes: there is nothing to fetch, and nothing to draw again.
        wanted.key = key;
        continue;
      }
      if (answered === undefined) {
        // Edited, and the answer to one of the edits on their way most likely brings it.
        if (due && key.startsWith('w:')) continue;
        if (this.#requests >= REQUESTS_AT_ONCE) continue;
      }
      void this.#ask(wanted);
    }
  }

  async #ask(wanted: Wanted): Promise<void> {
    const controller = new AbortController();
    wanted.asking = controller;
    this.#requests++;
    try {
      const result = await this.#persist(() => this.#client.getProduct(wanted.ref, {signal: controller.signal}), controller.signal);
      // It is current as long as nothing newer was heard of meanwhile, which `#isStale` sees by the key.
      wanted.key = result.key;
      if (result.contentHash !== wanted.loaded?.contentHash) this.#version++;
      wanted.loaded = result;
      this.#answered.delete(result.key);
    } catch (error) {
      if (controller.signal.aborted) return;
      wanted.failed = this.#client.keyFor(wanted.ref);
      this.#version++;
      console.warn((error as Error).message);
    } finally {
      this.#requests--;
      wanted.asking = null;
      this.#pump();
    }
  }

  /** Tries again after a failure that may pass, such as a service that is busy. */
  async #persist<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await action();
      } catch (error) {
        if (attempt === TRIES || this.#closed || signal?.aborted === true) throw error;
        await new Promise(resolve => setTimeout(resolve, RETRY_MS * attempt));
      }
    }
  }
}

function wantedOf(ref: ProductRef): Wanted {
  return {ref, loaded: null, key: null, asking: null, failed: null};
}
