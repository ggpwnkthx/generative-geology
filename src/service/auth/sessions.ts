// Sessions: what a session cookie stands for.
//
// research/04-hosting-and-identity.md, "Session rules": the cookie holds a random session id and
// nothing else, sign-in always issues a new one, idle and absolute expiry both apply, and sign-out
// deletes the session here rather than only in the browser. Whoever holds something open for a
// session — an event stream — is told the moment it ends, however it ends.
import {hashSecret, randomSecret} from './random.ts';

/** A session nobody uses for this long ends. An open event stream is not use. */
export const DEFAULT_SESSION_IDLE_MS = 24 * 60 * 60 * 1000;
/** A session ends this long after sign-in, however much it is used. */
export const DEFAULT_SESSION_ABSOLUTE_MS = 14 * 24 * 60 * 60 * 1000;

/** The longest delay a timer takes; a later end is reached in several steps. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export type Session = {
  /** The hash of the session id. It names the session inside the service and is not a credential. */
  readonly key: string;
  readonly userId: string;
  readonly signedInAt: number;
};

export interface SessionStore {
  /** Creates a session. The id goes into the cookie and is not kept. */
  create(userId: string): {readonly id: string; readonly session: Session};
  /** The live session a cookie names, or null. Finding it counts as use. */
  find(id: string): Session | null;
  end(key: string): void;
  /** Ends every session of a user, except one if it is named. */
  endAll(userId: string, exceptKey?: string): void;
  /** Calls the listener once, when the session ends. Returns a function that unsubscribes. */
  onEnd(key: string, listener: () => void): () => void;
  /** Stops the timers. */
  close(): void;
}

type Entry = {
  readonly session: Session;
  readonly listeners: Set<() => void>;
  lastUsedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
};

export class MemorySessionStore implements SessionStore {
  readonly #entries = new Map<string, Entry>();
  readonly #idleMs: number;
  readonly #absoluteMs: number;

  constructor(idleMs: number = DEFAULT_SESSION_IDLE_MS, absoluteMs: number = DEFAULT_SESSION_ABSOLUTE_MS) {
    this.#idleMs = idleMs;
    this.#absoluteMs = absoluteMs;
  }

  create(userId: string): {readonly id: string; readonly session: Session} {
    const id = randomSecret();
    const now = Date.now();
    const session: Session = {key: hashSecret(id), userId, signedInAt: now};
    const entry: Entry = {session, listeners: new Set(), lastUsedAt: now, timer: null};
    this.#entries.set(session.key, entry);
    this.#schedule(entry);
    return {id, session};
  }

  find(id: string): Session | null {
    const entry = this.#entries.get(hashSecret(id));
    if (entry === undefined) return null;
    const now = Date.now();
    // The timer may be late, and an expired session must not be served in the meantime.
    if (this.#endOf(entry) <= now) {
      this.end(entry.session.key);
      return null;
    }
    entry.lastUsedAt = now;
    return entry.session;
  }

  end(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#entries.delete(key);
    if (entry.timer !== null) clearTimeout(entry.timer);
    for (const listener of [...entry.listeners]) listener();
  }

  endAll(userId: string, exceptKey?: string): void {
    for (const {session} of [...this.#entries.values()]) {
      if (session.userId === userId && session.key !== exceptKey) this.end(session.key);
    }
  }

  onEnd(key: string, listener: () => void): () => void {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      listener();
      return () => undefined;
    }
    entry.listeners.add(listener);
    return () => void entry.listeners.delete(listener);
  }

  close(): void {
    for (const entry of this.#entries.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  #endOf(entry: Entry): number {
    return Math.min(entry.lastUsedAt + this.#idleMs, entry.session.signedInAt + this.#absoluteMs);
  }

  /** Ends the session when its time comes. Use moves the end, so the timer looks again. */
  #schedule(entry: Entry): void {
    const delay = Math.min(MAX_TIMER_MS, Math.max(0, this.#endOf(entry) - Date.now()));
    entry.timer = setTimeout(() => {
      if (this.#endOf(entry) <= Date.now()) this.end(entry.session.key);
      else this.#schedule(entry);
    }, delay);
    entry.timer.unref();
  }
}
