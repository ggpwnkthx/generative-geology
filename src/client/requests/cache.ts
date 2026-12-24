// The client's bounded cache of validated products.
//
// BUILD_PLAN.md, "Performance contract": the client keeps a bounded cache of validated products;
// all evict, and evicted data regenerates identically. Nothing here is a second copy of the
// service's cache: the service caches by key on the server, the client caches the bytes it has
// already verified, so a warm fetch costs no round trip at all.
//
// The service has its own bounded cache with the same shape. They are separate because the two
// packages may not depend on each other: the client runs in a browser and must not import the Bun
// service.

/** How many products the client cache holds by default. */
export const DEFAULT_MAX_PRODUCTS = 256;

/** How many bytes the client cache holds by default. */
export const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

export class ClientCache {
  readonly #entries = new Map<string, Uint8Array>();
  readonly #maxEntries: number;
  readonly #maxBytes: number;
  #bytes = 0;

  constructor(maxEntries: number = DEFAULT_MAX_PRODUCTS, maxBytes: number = DEFAULT_MAX_BYTES) {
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

  /** Bytes currently held. */
  get bytes(): number {
    return this.#bytes;
  }

  /** The bytes stored under a key, or undefined. */
  get(key: string): Uint8Array | undefined {
    return this.#entries.get(key);
  }

  /** Stores a product, evicting the oldest entries until both bounds hold again. */
  set(key: string, bytes: Uint8Array): void {
    const existing = this.#entries.get(key);
    if (existing !== undefined) {
      this.#bytes -= existing.length;
      this.#entries.delete(key);
    }
    this.#entries.set(key, bytes);
    this.#bytes += bytes.length;
    while (this.#entries.size > this.#maxEntries || this.#bytes > this.#maxBytes) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      const value = this.#entries.get(oldest.value);
      if (value !== undefined) this.#bytes -= value.length;
      this.#entries.delete(oldest.value);
      if (this.#entries.size === 0) break;
    }
  }

  /** Drops every entry whose key matches, and returns how many went. */
  deleteMatching(predicate: (key: string) => boolean): number {
    let dropped = 0;
    for (const [key, value] of [...this.#entries]) {
      if (!predicate(key)) continue;
      this.#bytes -= value.length;
      this.#entries.delete(key);
      dropped++;
    }
    return dropped;
  }

  clear(): void {
    this.#entries.clear();
    this.#bytes = 0;
  }
}
