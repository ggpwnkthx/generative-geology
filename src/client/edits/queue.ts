// The edit queue: every edit a player makes, from the dig to its outcome.
//
// BUILD_PLAN.md, "Service protocol", and research/03-lazy-determinism.md:
//
//   - an edit is in browser storage before it is sent, and stays until its outcome arrives, so a
//     sign-in redirect or a crash does not lose it;
//   - it names the edit before it, so several can be on their way at once — at most 8;
//   - when no answer arrives, or an error of a proxy, it is sent again with the same edit id, and
//     the service applies each id once;
//   - when an edit is rejected, so is every edit chained after it;
//   - a page the service has moved on from keeps its edits for the page that replaces it;
//   - an edit older than the retry window is not sent again, and none is ever sent for a user who
//     did not make it.
//
// The storage is the truth and what the queue holds in memory is a copy of it. Each change is one
// atomic step on the storage, so it does not matter which tab makes it, or where a crash falls: an
// edit is either still stored, and is sent again, or its outcome has arrived.
//
// One tab sends for all tabs of a user and world. See tabs.ts.
import {
  EDIT_SCHEMA_VERSION,
  INITIAL_REVISION,
  newerRevision,
  parseEditRequest,
  PROTOCOL_VERSION,
  type EditOperation,
  type EditPredecessor,
  type Revision,
} from '@planet/protocol';
import {afterChange, type EditStorage, type EditStorageChange, type StoredEdit} from './storage.ts';
import type {EditTabs, TabLink, TabMessage} from './tabs.ts';
import {EditRequestError, PageOutOfDateError, type EditTransport} from './transport.ts';

/** docs/numbers.md, "Continuous digging": at most 8 edits awaiting an answer. */
export const MAX_UNANSWERED_EDITS = 8;

/** docs/numbers.md, "Edit retry window": how long the service remembers an edit's outcome. */
export const EDIT_RETRY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** How long an edit waits for its answer before it is sent again. */
export const DEFAULT_EDIT_TIMEOUT_MS = 10_000;

/** The wait after a first failure, and the longest one: each failure in a row doubles it. */
export const DEFAULT_BACKOFF = {firstMs: 250, longestMs: 30_000};

/** Refusals of the edit itself. The service records none, but the same edit cannot do better. */
const REFUSED = new Set([400, 413]);

/** Client errors that say nothing about the edit or the user, and pass with time. */
const PASSING = new Set([408, 425, 429, 499]);

/** What became of an edit that has left the queue. */
type Verdict =
  | {readonly status: 'applied'; readonly revision: Revision}
  /** The service recorded a rejection. Trying again is a new edit. */
  | {readonly status: 'rejected'; readonly reason: string}
  /** The service would not take the edit as it is, for example because it reaches too far. */
  | {readonly status: 'refused'; readonly reason: string}
  /** The retry window passed without an answer. The world may or may not hold the edit. */
  | {readonly status: 'expired'};

export type EditSettlement = Verdict & {
  readonly editId: string;
  readonly operation: EditOperation;
  /** The earlier edit this one was chained after and fell with, or null when it is its own fate. */
  readonly after: string | null;
};

export type EditQueueState =
  | {readonly kind: 'running'}
  /** The session ended. Edits wait for `signedIn`. */
  | {readonly kind: 'signed-out'}
  /** Someone else is signed in. Edits wait until this queue's user is back. */
  | {readonly kind: 'other-user'}
  /**
   * The service speaks another version than this page. Nothing more is sent from here. The edits wait
   * for a page the service understands, which is this one after a reload, or another tab.
   */
  | {readonly kind: 'out-of-date'}
  /** The service will not hear of this world or this page. Edits wait for `signedIn` or a reload. */
  | {readonly kind: 'blocked'; readonly reason: string};

export type EditQueueOptions = {
  /** The user signed in now, from `GET /auth/session`. A new user needs a new queue. */
  readonly userId: string;
  readonly worldId: string;
  readonly storage: EditStorage;
  readonly tabs: EditTabs;
  readonly send: EditTransport;
  /**
   * The world revision the player is looking at, which a new chain starts from.
   *
   * Usually `() => client.worldRevision`, once the client has connected.
   */
  readonly worldRevision: () => Revision;
  /** Told of every edit that leaves the queue, once, in every open tab. */
  readonly onSettled: (settlement: EditSettlement) => void;
  readonly onStateChange?: ((state: EditQueueState) => void) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly backoff?: {readonly firstMs: number; readonly longestMs: number} | undefined;
  /** Milliseconds since 1970; injected for tests. */
  readonly clock?: (() => number) | undefined;
};

/**
 * How many edits a user has made that no outcome has arrived for, in all their worlds.
 *
 * The application asks before it signs the user out. Edits past the retry window are not counted:
 * nothing will send them any more.
 */
export async function unconfirmedEdits(
  storage: EditStorage,
  userId: string,
  now: number = Date.now(),
): Promise<number> {
  const edits = await storage.list(userId);
  return edits.filter(edit => !isExpired(edit, now)).length;
}

function isExpired(edit: StoredEdit, now: number): boolean {
  return now - edit.createdAt > EDIT_RETRY_WINDOW_MS;
}

export class EditQueue {
  readonly #options: EditQueueOptions;
  readonly #clock: () => number;
  readonly #link: TabLink;
  /** This user's unconfirmed edits to this world, in order, as the storage last had them. */
  #edits: readonly StoredEdit[] = [];
  /** The edits on their way, and what takes each one back. */
  readonly #sending = new Map<string, AbortController>();
  /** The newest world revision an answer reported. */
  #revision: Revision = INITIAL_REVISION;
  #state: EditQueueState = {kind: 'running'};
  /** True while this tab is the one that sends. */
  #leading = false;
  #closed = false;
  /** Rises at each sign-in, so a 401 to a request from before it is known to be old news. */
  #session = 0;
  /** Failures since the last decided answer, and the wait they caused, while it lasts. */
  #failures = 0;
  #wait: ReturnType<typeof setTimeout> | null = null;
  /** Rises at each wait. Edits sent together fail together, and that is one failure. */
  #round = 0;

  private constructor(options: EditQueueOptions) {
    this.#options = options;
    this.#clock = options.clock ?? Date.now;
    this.#link = options.tabs.join(message => this.#hear(message));
  }

  /**
   * Opens the queue of one user and world, with whatever an earlier page left in it.
   *
   * Edits left from before are sent without further ado. The caller vouches that `userId` is
   * signed in now: other tabs that still belong to someone else stop sending.
   */
  static async open(options: EditQueueOptions): Promise<EditQueue> {
    const queue = new EditQueue(options);
    try {
      await queue.#refresh();
    } catch (error) {
      queue.close();
      throw error;
    }
    queue.#link.post({kind: 'user', userId: options.userId});
    queue.#link.lead(JSON.stringify([options.userId, options.worldId]), () => {
      queue.#leading = true;
      // The tab that led before may have changed the storage without a word reaching this one.
      queue.#background(queue.#refresh());
    });
    return queue;
  }

  get userId(): string {
    return this.#options.userId;
  }

  get worldId(): string {
    return this.#options.worldId;
  }

  get state(): EditQueueState {
    return this.#state;
  }

  /** The edits to this world whose outcome has not arrived, oldest first, from every tab. */
  get unconfirmed(): readonly StoredEdit[] {
    return this.#edits;
  }

  /**
   * Stores an edit and queues it for sending. Resolves with its id once it is durable.
   *
   * It never waits for the service. When it rejects, the edit was not stored and will not be sent.
   */
  async enqueue(operation: EditOperation): Promise<string> {
    if (this.#closed) throw new Error('the edit queue is closed');
    const {userId, worldId} = this.#options;
    const editId = crypto.randomUUID();
    // An edit the service cannot read would hold up every edit behind it.
    const checked = parseEditRequest({
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId,
      predecessor: {kind: 'revision', revision: INITIAL_REVISION},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation,
    });
    if (!checked.ok) throw new Error(`not an edit: ${checked.error}`);

    await this.#update(edits => {
      const createdAt = this.#clock();
      const edit: StoredEdit = {
        userId,
        worldId,
        editId,
        position: (edits.at(-1)?.position ?? 0) + 1,
        predecessor: this.#predecessorAfter(edits, createdAt),
        schemaVersion: EDIT_SCHEMA_VERSION,
        operation: checked.value.operation,
        createdAt,
      };
      return {result: undefined, put: [edit]};
    });
    this.#link.post({kind: 'stored', userId, worldId});
    this.#pump();
    return editId;
  }

  /**
   * Says who is signed in now, after a sign-in that did not reload the page.
   *
   * The queue goes on when it is its own user, in every tab, and otherwise sends nothing more.
   */
  signedIn(userId: string): void {
    if (this.#closed) return;
    this.#link.post({kind: 'user', userId});
    this.#hearUser(userId);
  }

  /** Stops sending. What is unconfirmed stays stored, for the next queue of this user and world. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#endWait();
    for (const controller of this.#sending.values()) controller.abort();
    this.#sending.clear();
    this.#link.close();
  }

  /** What a new edit names: the last edit of the chain, or the revision a new chain starts from. */
  #predecessorAfter(edits: readonly StoredEdit[], now: number): EditPredecessor {
    const last = edits.at(-1);
    // An expired edit is about to be given up, and would take the new one with it.
    if (last !== undefined && last.overtakenAt === undefined && !edits.some(edit => isExpired(edit, now))) {
      return {kind: 'edit', editId: last.editId};
    }
    const seen = newerRevision(this.#revision, this.#options.worldRevision());
    return {kind: 'revision', revision: newerRevision(seen, last?.overtakenAt ?? INITIAL_REVISION)};
  }

  /** One atomic step on the stored edits, after which the copy in memory is up to date. */
  async #update<T>(decide: (edits: readonly StoredEdit[]) => EditStorageChange<T>): Promise<T> {
    const {storage, userId, worldId} = this.#options;
    const {result, edits} = await storage.update(userId, worldId, before => {
      const change = decide(before);
      return {...change, result: {result: change.result, edits: afterChange(before, change)}};
    });
    this.#edits = edits;
    const kept = new Set(edits.map(edit => edit.editId));
    for (const [editId, controller] of this.#sending) {
      if (kept.has(editId)) continue;
      this.#sending.delete(editId);
      controller.abort();
    }
    return result;
  }

  async #refresh(): Promise<void> {
    await this.#update(() => ({result: undefined}));
    this.#pump();
  }

  /** Sends whatever may be sent now. Safe to call at any time. */
  #pump(): void {
    if (this.#closed || !this.#leading || this.#state.kind !== 'running' || this.#wait !== null) return;

    const now = this.#clock();
    const expired = this.#edits.find(edit => isExpired(edit, now) && !this.#sending.has(edit.editId));
    if (expired !== undefined) {
      this.#background(this.#settle(expired.editId, {status: 'expired'}, null).then(() => this.#pump()));
      return;
    }

    // The oldest 8 and no others: one that failed still awaits its answer while it is not on its way.
    for (const edit of this.#edits.slice(0, MAX_UNANSWERED_EDITS)) {
      if (!this.#sending.has(edit.editId)) void this.#send(edit);
    }
  }

  /** Sends one edit once, and deals with what comes back. */
  async #send(edit: StoredEdit): Promise<void> {
    const {editId, predecessor, schemaVersion, operation} = edit;
    const controller = new AbortController();
    this.#sending.set(editId, controller);
    const round = this.#round;
    const session = this.#session;
    const timeout = setTimeout(() => controller.abort(), this.#options.timeoutMs ?? DEFAULT_EDIT_TIMEOUT_MS);
    try {
      const response = await this.#options.send({editId, predecessor, schemaVersion, operation}, controller.signal);
      if (response.outcome.status === 'retry') {
        this.#backOff(round);
      } else {
        this.#revision = newerRevision(this.#revision, response.worldRevision);
        await this.#settle(editId, response.outcome, response.worldRevision);
        this.#recover();
      }
    } catch (error) {
      // Settled by another tab, or the queue was closed: the failure is this one's own doing.
      if (this.#sending.get(editId) !== controller) return;
      await this.#fail(editId, error, round, session);
    } finally {
      clearTimeout(timeout);
      if (this.#sending.get(editId) === controller) this.#sending.delete(editId);
      this.#pump();
    }
  }

  async #fail(editId: string, error: unknown, round: number, session: number): Promise<void> {
    if (error instanceof PageOutOfDateError) {
      this.#retire();
      return;
    }
    const status = error instanceof EditRequestError ? error.status : null;
    if (status === null || status < 400 || status >= 500 || PASSING.has(status)) {
      this.#backOff(round);
      return;
    }
    const reason = (error as EditRequestError).message;
    if (REFUSED.has(status)) {
      try {
        await this.#settle(editId, {status: 'refused', reason}, null);
        this.#recover();
      } catch {
        this.#backOff(round);
      }
      return;
    }
    // The answer may be about a session that has been replaced since.
    if (session !== this.#session) this.#backOff(round);
    else if (status === 401) this.#pause({kind: 'signed-out'});
    // Not found is also what a user sees of a world that is not theirs, so nothing is given up.
    else this.#pause({kind: 'blocked', reason});
  }

  /**
   * Takes an edit out of the queue, with every edit chained after it unless it was applied.
   *
   * `worldRevision` is where the service said the world is, when it decided the edit. The edits
   * before it are then decided as well, though their answers have yet to come: see `overtakenAt`.
   */
  async #settle(editId: string, verdict: Verdict, worldRevision: Revision | null): Promise<void> {
    const settlements = await this.#update<EditSettlement[]>(edits => {
      const index = edits.findIndex(edit => edit.editId === editId);
      // Another tab had the answer first, and tells this one.
      if (index < 0) return {result: []};
      const gone = [edits[index]!];
      const goneIds = new Set([editId]);
      if (verdict.status !== 'applied') {
        for (const edit of edits.slice(index + 1)) {
          if (edit.predecessor.kind !== 'edit' || !goneIds.has(edit.predecessor.editId)) continue;
          gone.push(edit);
          goneIds.add(edit.editId);
        }
      }
      const put =
        worldRevision === null
          ? []
          : edits.slice(0, index).map(edit => ({
              ...edit,
              overtakenAt: newerRevision(edit.overtakenAt ?? INITIAL_REVISION, worldRevision),
            }));
      return {
        result: gone.map(edit => ({
          ...verdict,
          editId: edit.editId,
          operation: edit.operation,
          after: edit.editId === editId ? null : editId,
        })),
        remove: gone,
        put,
      };
    });
    if (settlements.length === 0) return;
    const {userId, worldId} = this.#options;
    this.#link.post({kind: 'settled', userId, worldId, settlements, worldRevision: this.#revision});
    this.#report(settlements);
  }

  /** Tells the application, from a task of its own: an error there must not stop the queue. */
  #report(settlements: readonly EditSettlement[]): void {
    for (const settlement of settlements) queueMicrotask(() => this.#options.onSettled(settlement));
  }

  #hear(message: TabMessage): void {
    if (message.kind === 'user') {
      this.#hearUser(message.userId);
      return;
    }
    if (message.userId !== this.#options.userId || message.worldId !== this.#options.worldId) return;
    if (message.kind === 'settled') {
      this.#revision = newerRevision(this.#revision, message.worldRevision);
      this.#report(message.settlements);
    }
    this.#background(this.#refresh());
  }

  #hearUser(userId: string): void {
    if (userId !== this.#options.userId) {
      this.#pause({kind: 'other-user'});
      return;
    }
    this.#session++;
    if (this.#state.kind === 'running' || this.#state.kind === 'out-of-date') return;
    this.#setState({kind: 'running'});
    this.#recover();
    this.#pump();
  }

  /**
   * Stops sending for good: no sign-in makes this page a newer one. Another tab may be one already, so
   * it is let to send. If it is as old as this one, it finds out with one round of requests.
   */
  #retire(): void {
    if (this.#closed) return;
    this.#endWait();
    this.#leading = false;
    this.#setState({kind: 'out-of-date'});
    this.#link.stepDown();
  }

  /** Stops sending until the user is known again. The first reason stands. */
  #pause(state: EditQueueState): void {
    if (this.#state.kind === 'out-of-date') return;
    if (this.#state.kind !== 'running' && state.kind !== 'other-user') return;
    this.#endWait();
    this.#setState(state);
  }

  #setState(state: EditQueueState): void {
    if (state.kind === this.#state.kind) return;
    this.#state = state;
    queueMicrotask(() => this.#options.onStateChange?.(state));
  }

  /** Waits before anything is sent again, longer after each failure in a row. */
  #backOff(round: number): void {
    if (this.#closed || this.#state.kind !== 'running' || round !== this.#round) return;
    this.#round++;
    const {firstMs, longestMs} = this.#options.backoff ?? DEFAULT_BACKOFF;
    const longest = Math.min(longestMs, firstMs * 2 ** this.#failures);
    this.#failures++;
    this.#endWait();
    // Between half and all of it, so that clients cut off together do not all come back together.
    this.#wait = setTimeout(
      () => {
        this.#wait = null;
        this.#pump();
      },
      longest * (0.5 + Math.random() / 2),
    );
  }

  /** The service decided an edit: whatever failed before, sending is worth another try at once. */
  #recover(): void {
    this.#failures = 0;
    this.#endWait();
  }

  #endWait(): void {
    if (this.#wait !== null) clearTimeout(this.#wait);
    this.#wait = null;
  }

  /** A step nobody waits for. If the storage fails it, the edits are still stored: try later. */
  #background(step: Promise<void>): void {
    step.catch(() => this.#backOff(this.#round));
  }
}
