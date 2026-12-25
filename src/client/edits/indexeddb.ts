// Unconfirmed edits in the browser's IndexedDB.
//
// Two things here are easy to get wrong:
//
//   - a write is only done when its transaction completes. A request that succeeded can still be
//     undone by the transaction around it, for example when the disk is full, and an edit sent on
//     the strength of the request would then be on the wire and nowhere else;
//   - browsers complete a transaction once the operating system has the data, before the disk
//     does, unless they are asked for strict durability.
//
// Each step is one readwrite transaction. The browser runs those one after another across all the
// tabs of a site, which is the atomicity EditStorage asks for.
import type {EditStorage, EditStorageChange, StoredEdit} from './storage.ts';

/*
 * The part of IndexedDB used here.
 *
 * It is spelled out rather than taken from the DOM's types, because this source is compiled by
 * several projects whose lib sets differ, and only some of them declare those.
 * tests/client/edit-storage.test.ts checks that the browser's own type fits it.
 */
type Target = {addEventListener(type: string, listener: () => void): void};
type Request<T> = Target & {readonly result: T; readonly error: Error | null};
type Range = {
  readonly lower: unknown;
  readonly upper: unknown;
  readonly lowerOpen: boolean;
  readonly upperOpen: boolean;
  includes(key: unknown): boolean;
};
type ObjectStore = {
  getAll(range: Range): Request<unknown[]>;
  put(value: unknown): unknown;
  delete(key: (string | number)[]): unknown;
};
type Transaction = Target & {
  readonly error: Error | null;
  objectStore(name: string): ObjectStore;
  abort(): void;
};
type Database = Target & {
  createObjectStore(name: string, options: {keyPath: string[]}): unknown;
  transaction(name: string, mode: 'readonly' | 'readwrite', options?: {durability: 'strict'}): Transaction;
  close(): void;
};
export type IndexedDbFactory = {
  open(name: string, version: number): Request<Database> & Target;
};

/** The platform's IndexedDB, and the ranges its keys are asked for with. */
export type IndexedDbPlatform = {
  readonly indexedDB: IndexedDbFactory;
  readonly IDBKeyRange: {bound(lower: unknown, upper: unknown): Range};
};

const VERSION = 1;
const STORE = 'edits';

export class IndexedDbEditStorage implements EditStorage {
  readonly #name: string;
  readonly #platform: IndexedDbPlatform;
  #database: Promise<Database> | null = null;

  constructor(name = 'planet-edits', platform: IndexedDbPlatform = globalThis as unknown as IndexedDbPlatform) {
    this.#name = name;
    this.#platform = platform;
  }

  update<T>(
    userId: string,
    worldId: string,
    decide: (edits: readonly StoredEdit[]) => EditStorageChange<T>,
  ): Promise<T> {
    return this.#run('readwrite', [userId, worldId], (edits, store) => {
      const change = decide(edits);
      for (const edit of change.remove ?? []) store.delete([edit.userId, edit.worldId, edit.position]);
      for (const edit of change.put ?? []) store.put(edit);
      return change.result;
    });
  }

  list(userId: string): Promise<readonly StoredEdit[]> {
    return this.#run('readonly', [userId], edits => edits);
  }

  /** One transaction over the edits whose key starts with `prefix`, resolved when it completes. */
  async #run<T>(
    mode: 'readonly' | 'readwrite',
    prefix: readonly string[],
    step: (edits: readonly StoredEdit[], store: ObjectStore) => T,
  ): Promise<T> {
    const database = await this.#open();
    return new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode, {durability: 'strict'});
      const store = transaction.objectStore(STORE);
      let done: {readonly result: T} | null = null;
      let thrown: unknown = null;

      // An array sorts after every string and number, so this range is every key with the prefix.
      const range = this.#platform.IDBKeyRange.bound([...prefix], [...prefix, []]);
      const request = store.getAll(range);
      request.addEventListener('success', () => {
        try {
          done = {result: step(request.result as StoredEdit[], store)};
        } catch (error) {
          thrown = error;
          transaction.abort();
        }
      });
      transaction.addEventListener('complete', () => {
        if (done !== null) resolve(done.result);
        else reject(new Error('the edit storage finished without reading anything'));
      });
      transaction.addEventListener('abort', () => {
        reject(thrown ?? transaction.error ?? new Error('the edit storage gave up on a change'));
      });
    });
  }

  /** The database, opened once and again after the browser or another tab closed it. */
  #open(): Promise<Database> {
    this.#database ??= new Promise<Database>((resolve, reject) => {
      const request = this.#platform.indexedDB.open(this.#name, VERSION);
      request.addEventListener('upgradeneeded', () => {
        request.result.createObjectStore(STORE, {keyPath: ['userId', 'worldId', 'position']});
      });
      request.addEventListener('success', () => {
        const database = request.result;
        const forget = (): void => {
          this.#database = null;
        };
        database.addEventListener('close', forget);
        // A newer build of the page wants to change the database, and waits for this one to let go.
        database.addEventListener('versionchange', () => {
          forget();
          database.close();
        });
        resolve(database);
      });
      request.addEventListener('error', () => {
        this.#database = null;
        reject(request.error ?? new Error('the edit storage could not be opened'));
      });
    });
    return this.#database;
  }
}
