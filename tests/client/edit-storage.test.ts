// The storages for unconfirmed edits.
//
// Bun has no IndexedDB. What can be shown here about that storage is the one thing a real browser
// will not do on request: fail a transaction after its requests have succeeded. The rest runs in a
// real browser, by edit-storage-browser.ts.
import {describe, expect, test} from 'bun:test';
import {IndexedDbEditStorage, MemoryEditStorage, type IndexedDbPlatform} from '@planet/client';
import {STORAGE_RULES} from './edit-storage-rules.ts';

describe('the storage in memory', () => {
  test.each(Object.entries(STORAGE_RULES))('%s', async (_name, rule) => {
    const storage = new MemoryEditStorage();
    await rule(storage, () => storage);
  });
});

class Events {
  readonly #listeners = new Map<string, (() => void)[]>();
  addEventListener(type: string, listener: () => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
  }
  fire(type: string): void {
    for (const listener of this.#listeners.get(type) ?? []) listener();
  }
}

/** An IndexedDB that holds nothing and ends its transactions when, and as, the test says. */
function handDriven(): {platform: IndexedDbPlatform; end: (how: 'complete' | 'abort') => void; durability: string[]} {
  let current = new Events();
  const range = {lower: null, upper: null, lowerOpen: false, upperOpen: false, includes: () => true};
  const durability: string[] = [];
  const soon = <T>(result: T): Events & {result: T; error: null} => {
    const request = Object.assign(new Events(), {result, error: null});
    queueMicrotask(() => request.fire('success'));
    return request;
  };
  const database = Object.assign(new Events(), {
    createObjectStore: () => ({}),
    close: () => {},
    transaction: (_store: string, _mode: string, options?: {durability: string}) => {
      durability.push(options?.durability ?? 'default');
      const transaction = Object.assign(new Events(), {
        error: new Error('the disk is full'),
        abort: () => {},
        objectStore: () => ({getAll: () => soon<unknown[]>([]), put: () => soon(null), delete: () => soon(null)}),
      });
      current = transaction;
      return transaction;
    },
  });
  return {
    platform: {indexedDB: {open: () => soon(database)}, IDBKeyRange: {bound: () => range}},
    end: how => current.fire(how),
    durability,
  };
}

describe('the storage in IndexedDB', () => {
  test.each(['complete', 'abort'] as const)('a write is over at the %s of its transaction, not of its request', async how => {
    const {platform, end, durability} = handDriven();
    let outcome = 'waiting';
    const writing = new IndexedDbEditStorage('test', platform)
      .update('ada', 'w', () => ({result: 'stored'}))
      .then(
        result => (outcome = result),
        (error: unknown) => (outcome = (error as Error).message),
      );
    // Every request has succeeded by now.
    await Bun.sleep(10);
    expect(outcome).toBe('waiting');
    end(how);
    await writing;
    expect(outcome).toBe(how === 'complete' ? 'stored' : 'the disk is full');
    expect(durability).toEqual(['strict']);
  });

  test("the browser's own IndexedDB fits what the storage expects of it", () => {
    // The typechecker is what checks this: neither name exists in Bun.
    const platform = (): IndexedDbPlatform => ({indexedDB, IDBKeyRange});
    expect(typeof platform).toBe('function');
  });
});
