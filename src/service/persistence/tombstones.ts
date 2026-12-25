// Tombstones: the record that a world was deleted.
//
// BUILD_PLAN.md, "Decisions": a tombstoned world answers like one the user cannot access and counts
// against the world cap until it is purged. This is v0, in memory; a world
// file carries them over a restart (world-file.ts). Outliving the 30-day edit retry window, and purging after it, need the durable store and are
// sprint 21's work.

export type Tombstone = {
  readonly worldId: string;
  readonly ownerId: string;
  readonly deletedAt: number;
};

export interface TombstoneStore {
  add(tombstone: Tombstone): void;
  has(worldId: string): boolean;
  /** How many deleted worlds still count against this user's cap. */
  countFor(ownerId: string): number;
  /** Gives one user's tombstones to another, when their accounts are merged. */
  transfer(from: string, to: string): void;
  /** Every tombstone, oldest first. */
  all(): Tombstone[];
}

export class MemoryTombstoneStore implements TombstoneStore {
  readonly #tombstones = new Map<string, Tombstone>();

  add(tombstone: Tombstone): void {
    if (!this.#tombstones.has(tombstone.worldId)) this.#tombstones.set(tombstone.worldId, tombstone);
  }

  has(worldId: string): boolean {
    return this.#tombstones.has(worldId);
  }

  countFor(ownerId: string): number {
    let count = 0;
    for (const tombstone of this.#tombstones.values()) if (tombstone.ownerId === ownerId) count++;
    return count;
  }

  transfer(from: string, to: string): void {
    for (const [worldId, tombstone] of this.#tombstones) {
      if (tombstone.ownerId === from) this.#tombstones.set(worldId, {...tombstone, ownerId: to});
    }
  }

  all(): Tombstone[] {
    return [...this.#tombstones.values()];
  }
}
