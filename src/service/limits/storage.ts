// How many bytes are kept for a user's worlds.
//
// Everything a world keeps comes from its seed and its edits. An edit that was applied or rejected
// is kept, for the log and for the answer a retry gets; one that was neither leaves nothing. The
// count belongs to the world, so it moves with the world when accounts are merged and goes when the
// world is deleted. A tombstone holds nothing worth counting.
//
// It estimates what the service holds. Sprint 21 can ask the durable store instead.
import type {SubmitResult, WorldState} from '../edits/state.ts';
import type {WorldStore} from '../edits/world.ts';

/** What it takes to remember that one edit changed one brick, or opened one patch. */
export const BRICK_RECORD_BYTES = 64;

export class StoredBytes {
  readonly #worlds: WorldStore;
  /** The bytes of each world's edits. An entry lasts as long as the world it is about. */
  readonly #edits = new WeakMap<WorldState, number>();

  constructor(worlds: WorldStore) {
    this.#worlds = worlds;
  }

  /** The bytes kept for all of a user's worlds. */
  of(userId: string): number {
    let total = 0;
    for (const {worldId, descriptor} of this.#worlds.ownedBy(userId)) {
      total += descriptor.seed.length + this.count(this.#worlds.state(worldId));
    }
    return total;
  }

  /** Counts what an edit left in a world, given the size of its request. */
  add(state: WorldState, requestBytes: number, result: SubmitResult): void {
    if (result.duplicate || result.outcome.status === 'retry') return;
    const {applied} = result;
    const records = applied === null ? 0 : applied.bricks.length + applied.fluidBricks.length + applied.patches.length;
    this.#edits.set(state, this.count(state) + requestBytes + records * BRICK_RECORD_BYTES);
  }

  /** The bytes of one world's edits. */
  count(state: WorldState): number {
    return this.#edits.get(state) ?? 0;
  }

  /** Sets what a world that was saved had counted. */
  restore(state: WorldState, bytes: number): void {
    this.#edits.set(state, bytes);
  }
}
