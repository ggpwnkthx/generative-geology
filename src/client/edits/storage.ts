// Where unconfirmed edits wait, and the rules every place for them has to keep.
//
// research/03-lazy-determinism.md, "Implementation notes": client storage is a cache and may be
// cleared at any time, with one exception — edits the service has not confirmed. They are kept by
// user and world, from before they are sent until their outcome arrives.
//
// The interface is one atomic step: read a world's edits, decide, write. Everything the queue does
// is such a step, and the storage runs them one after another even when they come from different
// tabs. That is what keeps two tabs from giving two edits the same place in the chain.
import type {EditOperation, EditPredecessor, Revision} from '@planet/protocol';

/** An edit whose outcome is not known yet, as it is stored. */
export type StoredEdit = {
  /** The user who made it. It is never shown to or sent for anyone else. */
  readonly userId: string;
  readonly worldId: string;
  readonly editId: string;
  /** Its place among this user's unconfirmed edits to this world, ascending. */
  readonly position: number;
  readonly predecessor: EditPredecessor;
  /** The schema the operation was written in, which a later build of the page must not change. */
  readonly schemaVersion: number;
  readonly operation: EditOperation;
  /** When it was made, in milliseconds since 1970: the retry window outlives any page. */
  readonly createdAt: number;
  /**
   * Set once a later edit has been answered while this one still waits.
   *
   * The service decides a chain in order, so this one is decided too and the world has moved on to
   * at least this revision. A new edit must start from there and not name this one.
   */
  readonly overtakenAt?: Revision;
};

/** What one step writes, and what it returns to its caller. */
export type EditStorageChange<T> = {
  readonly result: T;
  readonly remove?: readonly StoredEdit[];
  /** Added, or replacing the edit at the same position. */
  readonly put?: readonly StoredEdit[];
};

export interface EditStorage {
  /**
   * Runs one atomic step on a user's edits to one world.
   *
   * `decide` gets the edits in order of position. It must not wait for anything: the edits are only
   * held still while it runs. The promise resolves once the change is durable, and rejects, having
   * changed nothing, when it could not be made or `decide` threw.
   */
  update<T>(
    userId: string,
    worldId: string,
    decide: (edits: readonly StoredEdit[]) => EditStorageChange<T>,
  ): Promise<T>;

  /** Every unconfirmed edit of one user, in all their worlds. */
  list(userId: string): Promise<readonly StoredEdit[]>;
}

/** A world's edits after a change, in order of position. */
export function afterChange(edits: readonly StoredEdit[], change: EditStorageChange<unknown>): StoredEdit[] {
  const byPosition = new Map(edits.map(edit => [edit.position, edit]));
  for (const edit of change.remove ?? []) byPosition.delete(edit.position);
  for (const edit of change.put ?? []) byPosition.set(edit.position, edit);
  return [...byPosition.values()].sort((a, b) => a.position - b.position);
}

/**
 * Storage in memory, for tests.
 *
 * It outlives the queues that use it, so a test reloads a page by opening a second queue on it. It
 * copies what goes in and out, as a browser does, so no queue can change an edit behind its back.
 */
export class MemoryEditStorage implements EditStorage {
  #edits: readonly StoredEdit[] = [];

  async update<T>(
    userId: string,
    worldId: string,
    decide: (edits: readonly StoredEdit[]) => EditStorageChange<T>,
  ): Promise<T> {
    const isOurs = (edit: StoredEdit): boolean => edit.userId === userId && edit.worldId === worldId;
    const ours = structuredClone(this.#edits.filter(isOurs));
    const change = decide(ours);
    const others = this.#edits.filter(edit => !isOurs(edit));
    this.#edits = [...others, ...structuredClone(afterChange(ours, change))];
    return change.result;
  }

  async list(userId: string): Promise<readonly StoredEdit[]> {
    return structuredClone(this.#edits.filter(edit => edit.userId === userId));
  }
}
