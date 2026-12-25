// The bounded cache of generated products.
//
// BUILD_PLAN.md, "Performance contract": the service keeps bounded memory and disk caches; all
// evict, and evicted data regenerates identically. This is the memory half. Products are immutable
// for their key, so an entry can never be stale: a key that names an edited product at an older
// revision simply is not in the cache any more, because the client asks with the new key.
//
// Products are kept compressed, as they are sent: a brick of 320 kB takes a few kB.
//
// Eviction is first in, first out. A better policy needs the measured access patterns of sprint
// 12; what matters now is that the cache is bounded and that a miss costs exactly one generation.

/** A product as it is kept and sent. */
export type PackedProduct = {
  /** The canonical bytes, compressed with gzip. */
  readonly packed: Uint8Array;
  /** SHA-256 of the canonical bytes. */
  readonly contentHash: string;
};

/** How many products the cache holds by default. One dig gives up to 64 bricks a new key. */
export const DEFAULT_MAX_ENTRIES = 8192;

/** How many bytes the cache holds by default. */
export const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

export class ProductCache {
  readonly #entries = new Map<string, PackedProduct>();
  readonly #maxEntries: number;
  readonly #maxBytes: number;
  #bytes = 0;

  constructor(maxEntries: number = DEFAULT_MAX_ENTRIES, maxBytes: number = DEFAULT_MAX_BYTES) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error(`cache entry bound must be a positive integer, got ${maxEntries}`);
    }
    if (!Number.isInteger(maxBytes) || maxBytes < 1) {
      throw new Error(`cache byte bound must be a positive integer, got ${maxBytes}`);
    }
    this.#maxEntries = maxEntries;
    this.#maxBytes = maxBytes;
  }

  /** Products currently held. */
  get size(): number {
    return this.#entries.size;
  }

  /** Bytes currently held, compressed. */
  get bytes(): number {
    return this.#bytes;
  }

  /** The product stored under a key, or undefined. */
  get(key: string): PackedProduct | undefined {
    return this.#entries.get(key);
  }

  /** Stores a product, evicting the oldest entries until both bounds hold again. */
  set(key: string, product: PackedProduct): void {
    const existing = this.#entries.get(key);
    if (existing !== undefined) {
      this.#bytes -= existing.packed.length;
      this.#entries.delete(key);
    }
    this.#entries.set(key, product);
    this.#bytes += product.packed.length;
    while (this.#entries.size > this.#maxEntries || this.#bytes > this.#maxBytes) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      const value = this.#entries.get(oldest.value);
      if (value !== undefined) this.#bytes -= value.packed.length;
      this.#entries.delete(oldest.value);
      // A single product larger than the whole cache would evict everything and still not fit.
      if (this.#entries.size === 0) break;
    }
  }

  clear(): void {
    this.#entries.clear();
    this.#bytes = 0;
  }
}
