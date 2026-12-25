// NON-SHIPPING SPIKE CODE (sprint 05). A binary min-heap over sample indices with decrease-key.
//
// The order is (key, index), which is total, so what comes out never depends on the order things
// went in — the tie-break real generation needs, and part of its cost.

export class IndexedHeap {
  readonly #ids: Int32Array;
  readonly #keys: Float64Array;
  /** Where each sample sits in the heap, or -1. */
  readonly #at: Int32Array;
  #size = 0;

  constructor(capacity: number) {
    this.#ids = new Int32Array(capacity);
    this.#keys = new Float64Array(capacity);
    this.#at = new Int32Array(capacity).fill(-1);
  }

  get size(): number {
    return this.#size;
  }

  /** Adds a sample, or lowers its key; a key that is not lower is ignored. */
  push(id: number, key: number): void {
    let slot = this.#at[id]!;
    if (slot < 0) slot = this.#size++;
    else if (key >= this.#keys[slot]!) return;
    const ids = this.#ids;
    const keys = this.#keys;
    const at = this.#at;
    while (slot > 0) {
      const parent = (slot - 1) >> 1;
      const parentKey = keys[parent]!;
      const parentId = ids[parent]!;
      if (parentKey < key || (parentKey === key && parentId < id)) break;
      keys[slot] = parentKey;
      ids[slot] = parentId;
      at[parentId] = slot;
      slot = parent;
    }
    keys[slot] = key;
    ids[slot] = id;
    at[id] = slot;
  }

  /** Removes and returns the first sample. The heap must not be empty. */
  pop(): number {
    const ids = this.#ids;
    const keys = this.#keys;
    const at = this.#at;
    const top = ids[0]!;
    at[top] = -1;
    const size = --this.#size;
    if (size === 0) return top;
    const id = ids[size]!;
    const key = keys[size]!;
    let slot = 0;
    for (;;) {
      let child = 2 * slot + 1;
      if (child >= size) break;
      const right = child + 1;
      if (
        right < size &&
        (keys[right]! < keys[child]! || (keys[right]! === keys[child]! && ids[right]! < ids[child]!))
      ) {
        child = right;
      }
      const childKey = keys[child]!;
      const childId = ids[child]!;
      if (key < childKey || (key === childKey && id < childId)) break;
      keys[slot] = childKey;
      ids[slot] = childId;
      at[childId] = slot;
      slot = child;
    }
    keys[slot] = key;
    ids[slot] = id;
    at[id] = slot;
    return top;
  }
}
