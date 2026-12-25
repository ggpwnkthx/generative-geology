// What edit-storage-browser.ts loads into its pages.
import {BrowserTabs, EditQueue, editTransport, IndexedDbEditStorage, ProductClient} from '../../src/client/index.ts';
import {deepDig} from '../fixtures/slice/sites.ts';
import {STORAGE_RULES} from './edit-storage-rules.ts';

let queue: EditQueue | null = null;

export const editPage = {
  /** Runs every storage rule on a database of its own, and returns what failed. */
  async checkRules(): Promise<string[]> {
    const failures: string[] = [];
    for (const [index, [name, rule]] of Object.entries(STORAGE_RULES).entries()) {
      const reopen = (): IndexedDbEditStorage => new IndexedDbEditStorage(`rule-${index}`);
      await rule(reopen(), reopen).catch((error: unknown) => failures.push(`${name}: ${String(error)}`));
    }
    return failures;
  },

  async openQueue(worldId: string): Promise<void> {
    const client = new ProductClient({baseUrl: '', worldId});
    await client.connect();
    queue = await EditQueue.open({
      userId: 'ada',
      worldId,
      storage: new IndexedDbEditStorage(),
      tabs: new BrowserTabs(),
      send: editTransport({baseUrl: '', client}),
      worldRevision: () => client.worldRevision,
      onSettled: () => {},
    });
  },

  async dig(first: number, count: number): Promise<void> {
    for (let n = first; n < first + count; n++) {
      await queue!.enqueue(deepDig(n));
    }
  },

  state(): string {
    return queue!.state.kind;
  },

  waiting(): number {
    return queue!.unconfirmed.length;
  },
};

Object.assign(globalThis, {editPage});
