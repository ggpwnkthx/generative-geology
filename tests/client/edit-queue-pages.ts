// What the edit queue's tests share: pages that can be reloaded, and a service answered by hand.
import type {EditOperation, EditOutcome, EditResponse, Revision} from '@planet/protocol';
import {PROTOCOL_VERSION} from '@planet/protocol';
import {
  EditQueue,
  MemoryEditStorage,
  MemoryTabs,
  type EditQueueOptions,
  type EditQueueState,
  type EditSettlement,
  type EditTransport,
  type OutgoingEdit,
} from '@planet/client';

export const START: Revision = {epoch: 0, sequence: 0};

/** The nth dig: each has a brick of its own, so the order they were applied in can be read back. */
export function digAt(n: number): EditOperation {
  return {kind: 'dig', brick: {level: 0, i: n, j: 0, k: 0}, reach: 0};
}

/** Which dig an operation is. */
export function digNumber(operation: EditOperation): number {
  if (operation.kind !== 'dig') throw new Error('not a dig');
  return operation.brick.i;
}

/** Waits until something is true, and fails the test when it does not come true. */
export async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + 15_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`waited 15 s for ${what}`);
    await Bun.sleep(1);
  }
}

/** Lets everything that is ready to run do so, to show that something does not happen. */
export async function quiet(): Promise<void> {
  await Bun.sleep(30);
}

/** One open page: its queue, and what the application on it was told. */
export type Page = {
  readonly queue: EditQueue;
  readonly settled: EditSettlement[];
  readonly states: EditQueueState['kind'][];
};

/** One browser: the storage and the tabs that its pages share. */
export class Browser {
  readonly storage = new MemoryEditStorage();
  readonly tabs = new MemoryTabs();
  readonly #pages: Page[] = [];

  async open(options: Partial<EditQueueOptions> & Pick<EditQueueOptions, 'send'>): Promise<Page> {
    const settled: EditSettlement[] = [];
    const states: EditQueueState['kind'][] = [];
    const queue = await EditQueue.open({
      userId: 'ada',
      worldId: 'world-1',
      storage: this.storage,
      tabs: this.tabs,
      worldRevision: () => START,
      onSettled: settlement => settled.push(settlement),
      onStateChange: state => states.push(state.kind),
      backoff: {firstMs: 4, longestMs: 20},
      ...options,
    });
    const page = {queue, settled, states};
    this.#pages.push(page);
    return page;
  }

  /** Closes every page. Closing writes nothing, so it is also what a crash leaves behind. */
  close(): void {
    for (const page of this.#pages.splice(0)) page.queue.close();
  }
}

/** One request that waits for the test to answer it. */
export type Sent = {
  readonly edit: OutgoingEdit;
  readonly signal: AbortSignal;
  answer(outcome: EditOutcome, worldRevision?: Revision): void;
  fail(error: unknown): void;
};

/** A service whose answers the test gives, in any order it likes. */
export class HandService {
  readonly sent: Sent[] = [];

  readonly send: EditTransport = (edit, signal) =>
    new Promise<EditResponse>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      this.sent.push({
        edit,
        signal,
        answer: (outcome, worldRevision) =>
          resolve({
            protocolVersion: PROTOCOL_VERSION,
            worldId: 'world-1',
            editId: edit.editId,
            schemaVersion: edit.schemaVersion,
            outcome,
            worldRevision: worldRevision ?? (outcome.status === 'applied' ? outcome.revision : START),
            indexChanges: [],
            rebuiltProducts: [],
          }),
        fail: reject,
      });
    });

  /** The digs sent so far, in order, repeats included. */
  get digs(): number[] {
    return this.sent.map(sent => digNumber(sent.edit.operation));
  }

  /** The latest request for a dig, once it has been sent `times` times. */
  async request(dig: number, times = 1): Promise<Sent> {
    const of = (): Sent[] => this.sent.filter(sent => digNumber(sent.edit.operation) === dig);
    await until(() => of().length >= times, `dig ${dig} to be sent ${times} time(s)`);
    return of()[times - 1]!;
  }
}

export function applied(sequence: number): EditOutcome {
  return {status: 'applied', revision: {epoch: 0, sequence}};
}
