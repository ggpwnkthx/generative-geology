// How the tabs of one browser share a queue.
//
// The tabs share the stored edits, so they have to agree on two things: which of them sends, and
// what became of an edit another one sent. The first is a lock the browser gives to one tab at a
// time and takes back when that tab closes or crashes. The second is a message to the others.
//
// Neither is needed for the edits to be right. The storage keeps the chain in order, and the
// service applies an edit id once however many tabs send it. Without locks every tab sends, which
// costs duplicate requests and the limit on edits awaiting an answer, and nothing else.
import type {Revision} from '@planet/protocol';
import type {EditSettlement} from './queue.ts';

export type TabMessage =
  /** This user is the one signed in now. */
  | {readonly kind: 'user'; readonly userId: string}
  /** An edit was stored. */
  | {readonly kind: 'stored'; readonly userId: string; readonly worldId: string}
  /** Edits left the queue. */
  | {
      readonly kind: 'settled';
      readonly userId: string;
      readonly worldId: string;
      readonly settlements: readonly EditSettlement[];
      readonly worldRevision: Revision;
    };

/** One queue's connection to the other tabs. */
export interface TabLink {
  /** Tells every other tab. After `close` it does nothing. */
  post(message: TabMessage): void;
  /** Calls `onLead` once this is the only link holding `name`, and holds it until `close`. */
  lead(name: string, onLead: () => void): void;
  /** Lets the next tab lead, or stops waiting to. This link never leads after it. */
  stepDown(): void;
  close(): void;
}

export interface EditTabs {
  join(onMessage: (message: TabMessage) => void): TabLink;
}

/** The part of the Web Locks API used here, which not every lib set declares. */
type LockManager = {
  request(name: string, options: {signal: AbortSignal}, hold: () => Promise<void>): Promise<unknown>;
};

const CHANNEL = 'planet-edits';

/** The tabs of this browser, through its locks and its broadcast channel. */
export class BrowserTabs implements EditTabs {
  join(onMessage: (message: TabMessage) => void): TabLink {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: {data: unknown}): void => onMessage(event.data as TabMessage);
    const closing = new AbortController();
    const leading = new AbortController();
    const steppedDown = new Promise<void>(resolve => {
      leading.signal.addEventListener('abort', () => resolve());
    });
    return {
      post(message) {
        if (!closing.signal.aborted) channel.postMessage(message);
      },
      lead(name, onLead) {
        const {locks} = navigator as unknown as {locks?: LockManager};
        // Browsers offer locks only to pages served securely.
        if (locks === undefined) {
          onLead();
          return;
        }
        const hold = (): Promise<void> => {
          onLead();
          return steppedDown;
        };
        locks.request(`${CHANNEL}:${name}`, {signal: leading.signal}, hold).catch(() => {
          if (!leading.signal.aborted) onLead();
        });
      },
      stepDown() {
        leading.abort();
      },
      close() {
        closing.abort();
        leading.abort();
        channel.close();
      },
    };
  }
}

/** Tabs within one process, for tests: each `join` is a tab. */
export class MemoryTabs implements EditTabs {
  readonly #links = new Map<TabLink, (message: TabMessage) => void>();
  /** Who holds each name, first, and who waits for it. */
  readonly #waiting = new Map<string, {link: TabLink; onLead: () => void}[]>();

  join(onMessage: (message: TabMessage) => void): TabLink {
    const link: TabLink = {
      post: message => {
        if (!this.#links.has(link)) return;
        for (const [other, listener] of this.#links) {
          if (other === link) continue;
          const copy = structuredClone(message);
          queueMicrotask(() => {
            if (this.#links.has(other)) listener(copy);
          });
        }
      },
      lead: (name, onLead) => {
        const line = this.#waiting.get(name) ?? [];
        this.#waiting.set(name, line);
        line.push({link, onLead});
        if (line.length === 1) onLead();
      },
      stepDown: () => {
        for (const [name, line] of this.#waiting) {
          const rest = line.filter(entry => entry.link !== link);
          this.#waiting.set(name, rest);
          if (rest[0] !== undefined && rest[0] !== line[0]) rest[0].onLead();
        }
      },
      close: () => {
        this.#links.delete(link);
        link.stepDown();
      },
    };
    this.#links.set(link, onMessage);
    return link;
  }
}
