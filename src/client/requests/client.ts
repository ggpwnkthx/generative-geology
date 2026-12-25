// The product client: what a page asks for, what it trusts, and what it keeps.
//
// BUILD_PLAN.md, "Service protocol": the client loads the edited-product index for its area, then
// receives changes through edit responses and the event stream; inside a loaded area a product that
// is not listed is unedited and uses the shared planet key, and if a key does not match the
// service's index the service returns the current revision and the client asks again.
//
// Three rules make the bytes this client hands out trustworthy:
//
//   - a product is only accepted when its bytes hash to the hash the service reported, so a
//     corrupted or substituted body never reaches the screen;
//   - the key the service echoes must be the key that was asked for, so an answer for another
//     product cannot be mistaken for this one;
//   - the product's own identity must match the reference that was requested.
//
// The client generates nothing: it asks, verifies, caches and reports.
import {contentHash, decodeProduct, type BrickId, type PatchId, type Product, type ProfileName} from '@planet/core';
import {
  decodeBase64,
  formatProductKey,
  formatRevision,
  HEADERS,
  identityOf,
  identityText,
  INITIAL_REVISION,
  isRevision,
  newerRevision,
  parseCavitiesResponse,
  parseEditResponse,
  parseProductKey,
  parseServerTiming,
  parseWorldResponse,
  planetKey,
  productRef,
  PROTOCOL_VERSION,
  refText,
  worldKey,
  type BrickBox,
  type EditedProductIndex,
  type EditRequest,
  type EditResponse,
  type EventMessage,
  type IndexChange,
  type JobState,
  type ProductIdentity,
  type ProductRef,
  type Revision,
  type WorldResponse,
} from '@planet/protocol';
import {ClientCache} from './cache.ts';
import {EventStream} from './events.ts';
import {now, ProductTimings, type ProductTiming, type TimingSource, type TimingSummary} from './timing.ts';

export type ProductClientOptions = {
  /** Base URL of the service, for example `http://127.0.0.1:8787` or the viewer's `/api`. */
  readonly baseUrl: string;
  /** The world every request names. */
  readonly worldId: string;
  /** Injected for tests; the platform `fetch` by default. */
  readonly fetch?: typeof fetch | undefined;
  readonly maxCachedProducts?: number | undefined;
  readonly maxCachedBytes?: number | undefined;
};

export type FetchOptions = {
  readonly signal?: AbortSignal | undefined;
  /** Ask the service even when the client already holds the product. */
  readonly refresh?: boolean | undefined;
};

/** One product the client is willing to draw. */
export type ProductResult = {
  /** The key it was served under. */
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly contentHash: string;
  readonly product: Product;
  readonly source: TimingSource;
  readonly timing: ProductTiming;
};

/** What the overlay shows about the client. */
export type ClientStats = {
  readonly cachedProducts: number;
  readonly bytesResident: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly cacheHitRate: number;
  /** Bytes the client received from the service. */
  readonly bytesReceived: number;
  /** Bytes the client sent to the service. */
  readonly bytesSent: number;
  /** Fetches that reached the service, which is what a generation call is on this side. */
  readonly generationCalls: number;
  readonly cold: TimingSummary;
  readonly warm: TimingSummary;
  readonly jobs: readonly JobState[];
};

/**
 * The arguments the platform fetch takes.
 *
 * They are derived from `fetch` itself rather than named, because this source is compiled by several
 * projects whose lib sets differ, and only some of them declare the DOM's own type names.
 */
type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

function join(base: string, path: string): string {
  return `${base.endsWith('/') ? base.slice(0, -1) : base}${path}`;
}

export class ProductClient {
  readonly #base: string;
  readonly #worldId: string;
  /**
   * A fetch to use instead of the platform's, injected by tests.
   *
   * The platform `fetch` is deliberately not stored: a copy in a field loses its receiver, and a
   * browser answers a call to such a copy with "Illegal invocation". See `#request`.
   */
  readonly #fetchOverride: typeof fetch | undefined;
  readonly #cache: ClientCache;
  readonly #timings = new ProductTimings();
  /** Product identity text to the revision that keys it. */
  readonly #revisions = new Map<string, Revision>();
  /** Edited bricks, which the client widens its own culling bounds around. */
  readonly #bricks = new Map<string, {brick: {level: number; i: number; j: number; k: number}; revision: Revision}>();
  /** How many times each product has been asked for from the service. */
  readonly #fetches = new Map<string, number>();
  #planetId: string | null = null;
  #profile: ProfileName | null = null;
  /**
   * True once a stream snapshot has delivered the edited-product index.
   *
   * A planet key means "this product is unedited", and only the index can say that. Without one the
   * client asks the service for every product, because the service answers a stale key with the
   * current revision instead of the product — which is what keeps a stale index from ever showing
   * wrong terrain.
   */
  #indexLoaded = false;
  #worldRevision: Revision = INITIAL_REVISION;
  #jobs: JobState[] = [];
  #hits = 0;
  #misses = 0;
  #bytesReceived = 0;
  #bytesSent = 0;

  constructor(options: ProductClientOptions) {
    this.#base = options.baseUrl;
    this.#worldId = options.worldId;
    this.#fetchOverride = options.fetch;
    this.#cache = new ClientCache(options.maxCachedProducts, options.maxCachedBytes);
  }

  /**
   * One request.
   *
   * The platform `fetch` is called through a global reference, never through a stored copy: in a
   * browser the operation belongs to the global object, and a copy called any other way — as a
   * method of this client, or as a bare identifier — throws "Illegal invocation" before it sends
   * anything. An injected fetch is called directly.
   */
  #request(input: FetchInput, init?: FetchInit): Promise<Response> {
    const override = this.#fetchOverride;
    return override === undefined ? fetch(input, init) : override(input, init);
  }

  /** The world every request names. */
  get worldId(): string {
    return this.#worldId;
  }

  /** The planet the world is on, once the client has connected. */
  get planetId(): string | null {
    return this.#planetId;
  }

  /** The world's profile, once the client has connected. */
  get profile(): ProfileName | null {
    return this.#profile;
  }

  /** The world revision the client believes is current. */
  get worldRevision(): Revision {
    return this.#worldRevision;
  }

  /** Every timing recorded so far, oldest first. */
  get timings(): readonly ProductTiming[] {
    return this.#timings.timings;
  }

  /**
   * Reads the world's description: its planet, its profile and its head.
   *
   * The client needs the planet before it can key an unedited product, so this is the first call.
   */
  async connect(): Promise<WorldResponse> {
    const response = await this.#request(join(this.#base, `/worlds/${encodeURIComponent(this.#worldId)}`));
    if (!response.ok) throw new Error(`the service answered ${response.status} for world ${this.#worldId}`);
    const parsed = parseWorldResponse(await response.json());
    if (!parsed.ok) throw new Error(`the service described the world unreadably: ${parsed.error}`);
    this.#planetId = parsed.value.planetId;
    this.#profile = parsed.value.profile;
    this.#worldRevision = parsed.value.worldRevision;
    return parsed.value;
  }

  /** The key this client would ask for: the world key when the index says the product is edited. */
  keyFor(ref: ProductRef): string {
    const revision = this.#revisions.get(identityText(identityOf(ref)));
    if (revision === undefined) {
      if (this.#planetId === null) throw new Error('the client has not connected to a world yet');
      return formatProductKey(planetKey(this.#planetId, ref));
    }
    return formatProductKey(worldKey(this.#worldId, ref, revision));
  }

  /** True when a key is the one the client would ask for its product under now. */
  #isCurrent(key: string): boolean {
    const parsed = parseProductKey(key);
    return parsed !== null && this.keyFor(parsed.ref) === key;
  }

  /** True once the client holds the edited-product index a stream snapshot delivered. */
  get indexLoaded(): boolean {
    return this.#indexLoaded;
  }

  /** Replaces the index with one the stream delivered. */
  applyIndex(index: EditedProductIndex): void {
    this.#indexLoaded = true;
    this.#revisions.clear();
    this.#bricks.clear();
    for (const entry of index.products) {
      this.#revisions.set(identityText(entry.identity), entry.revision);
    }
    for (const entry of index.bricks) {
      this.#bricks.set(brickText(entry.brick), entry);
    }
  }

  /**
   * Applies the index changes an edit or a revision event carried.
   *
   * Answers and events travel on their own, so a change can arrive after a newer one for the same
   * product. The newer one stands: going back would draw the terrain without the later edit.
   *
   * Either way the product is dropped from the cache under every key but its current one: the
   * planet key is no longer the right key for it, and an older world key is no longer the revision
   * the client wants to draw. That holds for a change that brings no news as well. The client may
   * have learned of it from a snapshot or a stale key, and those drop nothing.
   */
  applyIndexChanges(changes: readonly IndexChange[]): void {
    for (const change of changes) {
      if (change.kind === 'product') {
        const text = identityText(change.identity);
        this.#revisions.set(text, latest(this.#revisions.get(text), change.revision));
        this.#cache.deleteMatching(key => key.includes(`:${text}:`) && !this.#isCurrent(key));
      } else {
        const text = brickText(change.brick);
        const revision = latest(this.#bricks.get(text)?.revision, change.revision);
        this.#bricks.set(text, {brick: change.brick, revision});
      }
    }
  }

  /** The revision that keys a product, or null when the index says it is unedited. */
  revisionFor(identity: ProductIdentity): Revision | null {
    return this.#revisions.get(identityText(identity)) ?? null;
  }

  /** The edited bricks the client knows about, around which it widens its own culling bounds. */
  get editedBricks(): readonly {brick: {level: number; i: number; j: number; k: number}; revision: Revision}[] {
    return [...this.#bricks.values()];
  }

  /** How many times a product has been asked for from the service. */
  fetchesFor(identity: ProductIdentity): number {
    return this.#fetches.get(identityText(identity)) ?? 0;
  }

  /**
   * Fetches one product.
   *
   * A stale key is answered with the current one and asked again, once: that is what the protocol
   * says a stale index costs.
   */
  async getProduct(ref: ProductRef, options: FetchOptions = {}): Promise<ProductResult> {
    const started = now();
    let key = this.keyFor(ref);

    // A world-scoped key names one revision and is immutable for it. A planet-scoped key means
    // "unedited", which only the index can vouch for.
    const servable = key.startsWith('w:') || this.#indexLoaded;
    const cached = options.refresh === true || !servable ? undefined : this.#cache.get(key);
    if (cached !== undefined) {
      this.#hits++;
      const timing = this.#record(key, 'client-cache', {queueMs: 0, generationMs: 0, transferMs: 0});
      return {
        key,
        bytes: cached,
        contentHash: contentHash(cached),
        product: decodeProduct(cached),
        source: 'client-cache',
        timing,
      };
    }

    this.#misses++;
    const identity = identityText(identityOf(ref));
    this.#fetches.set(identity, (this.#fetches.get(identity) ?? 0) + 1);

    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = {[HEADERS.worldId]: this.#worldId};
      // The minimum revision is not part of the key: it says how current the answer must be.
      headers[HEADERS.minWorldRevision] = formatRevision(this.#worldRevision);
      const response = await this.#request(`${join(this.#base, '/products')}?key=${encodeURIComponent(key)}`, {
        headers,
        signal: options.signal ?? null,
      });

      if (response.status === 409) {
        const body = (await response.json()) as {currentKey?: unknown; productRevision?: unknown};
        this.#learnFromStaleKey(ref, key, body.productRevision);
        const currentKey = typeof body.currentKey === 'string' ? parseProductKey(body.currentKey) : null;
        if (currentKey === null || attempt > 0) {
          throw new Error(`the service refused the key for ${refText(ref)} twice`);
        }
        if (refText(currentKey.ref) !== refText(ref)) {
          throw new Error(`the service offered ${refText(currentKey.ref)} instead of ${refText(ref)}`);
        }
        key = this.keyFor(ref);
        continue;
      }
      if (!response.ok) throw new Error(`the service answered ${response.status} for ${key}`);

      const bytes = new Uint8Array(await response.arrayBuffer());
      this.#bytesReceived += bytes.length;
      const reported = response.headers.get(HEADERS.productHash);
      const computed = contentHash(bytes);
      if (reported !== computed) {
        throw new Error(`product ${key} hashes to ${computed}, but the service reported ${String(reported)}`);
      }
      const echoed = response.headers.get(HEADERS.productKey);
      if (echoed !== key) {
        throw new Error(`the service answered for ${String(echoed)} instead of ${key}`);
      }
      const product = decodeProduct(bytes);
      if (refText(productRef(product)) !== refText(ref)) {
        throw new Error(`the service answered with ${refText(productRef(product))} instead of ${refText(ref)}`);
      }

      const roundTrip = now() - started;
      const server = parseServerTiming(response.headers.get(HEADERS.serverTiming) ?? '');
      const queueMs = server.queueMs ?? 0;
      const generationMs = server.generationMs ?? 0;
      const transferMs = Math.max(0, roundTrip - queueMs - generationMs);
      const source: TimingSource =
        response.headers.get(HEADERS.productSource) === 'service-cache' ? 'service-cache' : 'generated';

      this.#cache.set(key, bytes);
      const timing = this.#record(key, source, {queueMs, generationMs, transferMs});
      return {key, bytes, contentHash: computed, product, source, timing};
    }

    throw new Error(`the service refused the key for ${refText(ref)} twice`);
  }

  /**
   * Posts an edit and learns from the answer.
   *
   * The rebuilt products are verified and cached, so the client does not ask again for what the
   * edit already returned. One that a newer edit has replaced in the meantime is not kept: nothing
   * would ask for it.
   */
  async postEdit(request: Omit<EditRequest, 'protocolVersion' | 'worldId'>): Promise<EditResponse> {
    const body = JSON.stringify({protocolVersion: PROTOCOL_VERSION, worldId: this.#worldId, ...request});
    this.#bytesSent += body.length;
    const response = await this.#request(join(this.#base, '/edits'), {
      method: 'POST',
      headers: {'content-type': 'application/json', [HEADERS.request]: '1'},
      body,
    });
    if (!response.ok) throw new Error(`the service answered ${response.status} for edit ${request.editId}`);
    const parsed = parseEditResponse(await response.json());
    if (!parsed.ok) throw new Error(`the service answered an edit unreadably: ${parsed.error}`);
    await this.applyEditResponse(parsed.value);
    return parsed.value;
  }

  /**
   * Learns from the answer to an edit, whoever posted it: see `postEdit`.
   *
   * What the edit changed is known at once. Unpacking the products takes a moment, so whether one is
   * still current is asked after that.
   */
  async applyEditResponse(response: EditResponse): Promise<void> {
    this.#worldRevision = newerRevision(this.#worldRevision, response.worldRevision);
    this.applyIndexChanges(response.indexChanges);
    // Side by side: each takes a few turns of the event loop, and a page has a frame between them.
    const unpacked = await Promise.all(
      response.rebuiltProducts.map(async product => {
        const packed = decodeBase64(product.bytes);
        if (packed === null) throw new Error(`rebuilt product ${product.key} is not canonical base64`);
        return {product, bytes: await unpack(packed)};
      }),
    );
    for (const {product, bytes} of unpacked) {
      if (contentHash(bytes) !== product.contentHash) {
        throw new Error(`rebuilt product ${product.key} does not hash to what the service reported`);
      }
      this.#bytesReceived += bytes.length;
      if (this.#isCurrent(product.key)) this.#cache.set(product.key, bytes);
    }
  }

  /**
   * The bricks that natural cavities may open under a surface cell. With `editedBricks` these are all
   * the bricks there is anything to see in: the ground elsewhere is what the patches show. They are
   * the planet's, so no edit changes them and one answer is enough.
   */
  async cavityBricks(cell: PatchId, options: {signal?: AbortSignal | undefined} = {}): Promise<readonly BrickId[]> {
    const {face, level, x, y} = cell;
    const response = await this.#request(
      join(this.#base, `/worlds/${encodeURIComponent(this.#worldId)}/cavities?cell=${face}.${level}.${x}.${y}`),
      {signal: options.signal ?? null},
    );
    if (!response.ok) throw new Error(`the service answered ${response.status} for the cavities of a cell`);
    const parsed = parseCavitiesResponse(await response.json());
    if (!parsed.ok) throw new Error(`the service listed cavities unreadably: ${parsed.error}`);
    return parsed.value.bricks;
  }

  /** Counts bytes that were sent to the service for this client by someone else. */
  recordBytesSent(bytes: number): void {
    this.#bytesSent += bytes;
  }

  /**
   * Opens the event stream and keeps the index current from it.
   *
   * The stream runs in the background; the returned handle closes it.
   */
  openEvents(
    options: {
      area?: BrickBox | undefined;
      onMessage?: ((message: EventMessage) => void) | undefined;
      onClose?: ((reason: string) => void) | undefined;
    } = {},
  ): EventStream {
    const stream = new EventStream(this.#base, {
      worldId: this.#worldId,
      area: options.area,
      fetch: this.#fetchOverride,
      onMessage: message => {
        this.applyEvent(message);
        options.onMessage?.(message);
      },
      onClose: options.onClose,
    });
    void stream.run();
    return stream;
  }

  /** Applies one stream message to what the client believes. */
  applyEvent(message: EventMessage): void {
    switch (message.type) {
      case 'snapshot':
        this.#worldRevision = message.worldRevision;
        this.applyIndex(message.index);
        this.#jobs = [...message.jobs];
        break;
      case 'revision':
        this.#worldRevision = newerRevision(this.#worldRevision, message.worldRevision);
        this.applyIndexChanges(message.changes);
        break;
      case 'job':
        this.#jobs = this.#jobs.filter(job => job.key !== message.job.key).concat(message.job);
        break;
      case 'keep-alive':
        break;
    }
  }

  /**
   * Folds a GPU upload into the fetch it belongs to.
   *
   * A product is fetched first and uploaded afterwards, so the upload is measured by whoever draws
   * and reported here; one fetch stays one timing.
   */
  recordUpload(key: string, uploadMs: number): boolean {
    const timings = this.#timings.timings;
    for (let index = timings.length - 1; index >= 0; index--) {
      const timing = timings[index]!;
      if (timing.key !== key) continue;
      const totalMs = timing.queueMs + timing.generationMs + timing.transferMs + uploadMs;
      return this.#timings.amend(key, {uploadMs, totalMs});
    }
    return false;
  }

  /** What the overlay shows. */
  stats(): ClientStats {
    const total = this.#hits + this.#misses;
    return {
      cachedProducts: this.#cache.size,
      bytesResident: this.#cache.bytes,
      cacheHits: this.#hits,
      cacheMisses: this.#misses,
      cacheHitRate: total === 0 ? 0 : this.#hits / total,
      bytesReceived: this.#bytesReceived,
      bytesSent: this.#bytesSent,
      generationCalls: this.#misses,
      cold: this.#timings.cold(),
      warm: this.#timings.warm(),
      jobs: this.#jobs,
    };
  }

  /** Empties the client's cache. Evicted data regenerates identically, so this loses nothing. */
  clearCache(): void {
    this.#cache.clear();
  }

  #record(
    key: string,
    source: TimingSource,
    parts: {queueMs: number; generationMs: number; transferMs: number},
  ): ProductTiming {
    const timing: ProductTiming = {
      key,
      source,
      queueMs: parts.queueMs,
      generationMs: parts.generationMs,
      transferMs: parts.transferMs,
      uploadMs: 0,
      totalMs: parts.queueMs + parts.generationMs + parts.transferMs,
    };
    this.#timings.record(timing);
    return timing;
  }

  /**
   * Takes in the revision the service gave when it refused a key.
   *
   * It puts right what the client believed when it asked, even if that means going back. If the
   * client has learned something else since, the answer may be the older news of the two.
   */
  #learnFromStaleKey(ref: ProductRef, asked: string, productRevision: unknown): void {
    const identity = identityText(identityOf(ref));
    const asBefore = this.keyFor(ref) === asked;
    if (productRevision === null) {
      // The product is unedited after all: the planet key is the right one.
      if (asBefore) this.#revisions.delete(identity);
      return;
    }
    if (!isRevision(productRevision)) return;
    this.#revisions.set(identity, asBefore ? productRevision : latest(this.#revisions.get(identity), productRevision));
  }
}

/** The newer of the revision already known, if there is one, and one just heard of. */
function latest(known: Revision | undefined, heard: Revision): Revision {
  return known === undefined ? heard : newerRevision(known, heard);
}

/** Undoes gzip. */
async function unpack(packed: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(new Uint8Array(packed)).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The canonical text of a brick, matching the service's. */
function brickText(brick: {level: number; i: number; j: number; k: number}): string {
  return `${brick.level}.${brick.i}.${brick.j}.${brick.k}`;
}
