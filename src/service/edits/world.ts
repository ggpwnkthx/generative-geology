// The world store: worlds, their heads, their edits and the answers a retry gets.
//
// BUILD_PLAN.md, "Service protocol":
//
//   - the service looks up (worldId, editId) *before* it checks the predecessor, so a known id
//     returns the recorded outcome and is not applied again;
//   - an edit applies only if its predecessor was applied and is still the world's latest edit;
//   - requests can arrive out of order, so an early edit is held briefly, within a limit, until its
//     predecessor arrives; if it does not arrive the service answers a retryable "predecessor
//     missing", which is not recorded as an outcome;
//   - if an edit is rejected, every edit chained after it is rejected too.
//
// Working out what an edit changes can take a second, so it happens elsewhere (jobs/generator.ts)
// while this thread goes on answering. A world applies one edit at a time: until that is done nobody
// knows the world's head, so everything that depends on it waits. Other worlds do not.
//
// Everything here is in memory. Sprints 20 and 21 replace the store with a database — the world
// head written in the same transaction as each edit, retry records kept for the retry window,
// compaction into brick checkpoints — and none of the semantics above change.
import {describePlanet, NO_EDITS, normalizeSeed, planetId as planetIdOf, withEdit, type EditResult, type ProfileName} from '@planet/core';
import {
  compareRevisions,
  formatRevision,
  INITIAL_REVISION,
  revisionEquals,
  type EditOutcome,
  type EditRequest,
  type Revision,
} from '@planet/protocol';
import type {Generator} from '../jobs/generator.ts';
import {editedState, recordEdit} from './index.ts';
import type {AppliedEdit, SubmitResult, WaitingEdit, World, WorldState} from './state.ts';

/** How long an edit whose predecessor has not arrived is held before it is answered. */
export const DEFAULT_HOLD_MS = 250;

/** Thrown when a world id names no world. */
export class UnknownWorldError extends Error {
  constructor(worldId: string) {
    super(`no world named ${worldId}`);
    this.name = 'UnknownWorldError';
  }
}

/** Thrown when a world may not be exported or shared. */
export class DevWorldError extends Error {
  constructor(worldId: string) {
    super(`world ${worldId} is a dev world: dev worlds are disposable and may not be exported or shared`);
    this.name = 'DevWorldError';
  }
}

/** A change to a world's head and index, as the event stream carries it. */
export type WorldChange = {
  readonly worldId: string;
  readonly revision: Revision;
  readonly changes: SubmitResult['indexChanges'];
};

/** Works out what an operation changes in a world with these edits, on a worker. */
export type ApplyOperation = Generator['edit'];

/** `wait` is for an edit that will be decided once the one being applied is; `hold` for one whose predecessor is missing. */
type Decision = {kind: 'apply'} | {kind: 'reject'; reason: string} | {kind: 'wait'} | {kind: 'hold'};

/** What a request that applied nothing gets. */
function unchanged(state: WorldState, outcome: EditOutcome, duplicate = false): SubmitResult {
  return {
    outcome,
    worldRevision: state.head.revision,
    indexChanges: [],
    applied: null,
    edited: editedState(state),
    duplicate,
  };
}

/** A world nothing has been done to. */
export function newWorldState(world: World): WorldState {
  return {
    world,
    head: {revision: INITIAL_REVISION, latestEditId: null},
    applied: new Map(),
    outcomes: new Map(),
    edits: NO_EDITS,
    bricks: new Map(),
    patches: new Map(),
    changes: new Map(),
    products: new Map(),
    waiting: [],
    applying: null,
  };
}

export class WorldStore {
  readonly #states = new Map<string, WorldState>();
  readonly #listeners = new Set<(change: WorldChange) => void>();
  readonly #apply: ApplyOperation;
  readonly #holdMs: number;

  constructor(apply: ApplyOperation, holdMs: number = DEFAULT_HOLD_MS) {
    if (!Number.isInteger(holdMs) || holdMs < 0) {
      throw new Error(`hold time must be a non-negative integer, got ${holdMs}`);
    }
    this.#apply = apply;
    this.#holdMs = holdMs;
  }

  /** How long an early edit is held. */
  get holdMs(): number {
    return this.#holdMs;
  }

  /** How many worlds the store holds. */
  get size(): number {
    return this.#states.size;
  }

  /**
   * Creates a world for its owner from seed text and a profile.
   *
   * The seed is normalized here, once, and the normalized bytes are what the descriptor carries;
   * no generation path normalizes again.
   */
  createWorld(seedText: string, profile: ProfileName, ownerId: string): World {
    const seed = normalizeSeed(seedText);
    const descriptor = describePlanet(seed, profile);
    const worldId = crypto.randomUUID();
    const world: World = {
      worldId,
      ownerId,
      descriptor,
      planetId: planetIdOf(descriptor),
      profile,
      dev: profile === 'dev',
    };
    this.#states.set(worldId, newWorldState(world));
    return world;
  }

  /** Puts back a world that was saved. */
  restore(state: WorldState): void {
    const {worldId} = state.world;
    if (this.#states.has(worldId)) throw new Error(`world ${worldId} exists already`);
    this.#states.set(worldId, state);
  }

  /** Every world, in the order they were created. */
  states(): WorldState[] {
    return [...this.#states.values()];
  }

  /** The world with this id, or undefined. */
  getWorld(worldId: string): World | undefined {
    return this.#states.get(worldId)?.world;
  }

  /**
   * The state of a world, or undefined.
   *
   * It says nothing about who may see it: a request goes through `authorize` (auth/authorize.ts).
   */
  find(worldId: string): WorldState | undefined {
    return this.#states.get(worldId);
  }

  /** The worlds a user owns, in the order they were created. */
  ownedBy(ownerId: string): World[] {
    return [...this.#states.values()].map(state => state.world).filter(world => world.ownerId === ownerId);
  }

  /** Gives every world of one user to another, when their accounts are merged. */
  transfer(from: string, to: string): void {
    for (const state of this.#states.values()) {
      if (state.world.ownerId === from) state.world = {...state.world, ownerId: to};
    }
  }

  /**
   * Forgets a world and everything in it.
   *
   * An edit that is not decided yet is refused as one to a world that does not exist, which is what
   * it now is. That goes for the one being applied too: what comes of it is dropped. The tombstone
   * that keeps the id from coming back is the caller's (auth/delete.ts).
   */
  remove(worldId: string): void {
    const state = this.#states.get(worldId);
    if (state === undefined) return;
    this.#states.delete(worldId);
    for (const entry of takeUndecided(state)) entry.reject(new UnknownWorldError(worldId));
  }

  /** The state of a world. */
  state(worldId: string): WorldState {
    const state = this.#states.get(worldId);
    if (state === undefined) throw new UnknownWorldError(worldId);
    return state;
  }

  /** The head of a world: its revision and latest edit id. */
  head(worldId: string): {revision: Revision; latestEditId: string | null} {
    return this.state(worldId).head;
  }

  /**
   * Refuses to let a world be exported or shared when it is a `dev` world.
   *
   * The export and share endpoints arrive with the durable store; the refusal is enforced here, at
   * the boundary every one of them will go through.
   */
  assertExportable(worldId: string): World {
    const world = this.state(worldId).world;
    if (world.dev) throw new DevWorldError(worldId);
    return world;
  }

  /** Subscribes to head and index changes. Returns a function that unsubscribes. */
  onChange(listener: (change: WorldChange) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Submits an edit.
   *
   * A known edit id returns its recorded outcome and applies nothing. An edit whose predecessor is
   * the head applies, once no other is being applied. An edit whose predecessor was applied but is no
   * longer the head, or was itself rejected, is rejected and recorded, and so is one that the world
   * as it is does not allow. An edit whose predecessor has not arrived is held for `holdMs`; if the
   * predecessor arrives in that time the edit is decided after it, however long that takes, and
   * otherwise it is answered with a retryable outcome that is not recorded.
   *
   * Rejects when the edit could not be worked out. Nothing is recorded then either.
   */
  submit(request: EditRequest): Promise<SubmitResult> {
    const state = this.state(request.worldId);
    return new Promise<SubmitResult>((resolve, reject) => {
      const entry: WaitingEdit = {
        request,
        resolve,
        reject,
        overdue: false,
        timer: setTimeout(() => {
          entry.overdue = true;
          this.#decide(state);
        }, this.#holdMs),
      };
      state.waiting.push(entry);
      this.#decide(state);
    });
  }

  /** Answers every edit that is not decided and stops the timers. */
  close(): void {
    for (const state of this.#states.values()) {
      for (const entry of takeUndecided(state)) entry.resolve(retry(state, 'the service is stopping'));
    }
  }

  /**
   * Decides every waiting edit that can be decided now.
   *
   * They are looked at in arrival order, and one that still has to wait is left alone rather than
   * blocking the ones behind it: an edit can only apply when its predecessor is the head, so nothing
   * can be applied out of order. Each decision can settle others, so this goes on until none does.
   *
   * The retry record comes first, for an edit that has waited as much as for a new one. A client that
   * resends an edit while the first copy is waiting has two copies here; once one is decided, the
   * other must return that outcome rather than be judged again, against a world it is already in.
   */
  #decide(state: WorldState): void {
    for (let progressed = true; progressed; ) {
      progressed = false;
      for (const entry of [...state.waiting]) {
        const recorded = state.outcomes.get(entry.request.editId);
        const decision = recorded === undefined ? this.#classify(state, entry.request) : null;
        if (decision?.kind === 'wait') continue;
        if (decision?.kind === 'hold' && (!entry.overdue || this.#isComing(state, entry))) continue;

        progressed = true;
        state.waiting.splice(state.waiting.indexOf(entry), 1);
        clearTimeout(entry.timer);
        if (recorded !== undefined) entry.resolve(unchanged(state, recorded.outcome, true));
        else if (decision?.kind === 'apply') this.#start(state, entry);
        else if (decision?.kind === 'reject') entry.resolve(reject(state, entry.request, decision.reason));
        else entry.resolve(retry(state, 'predecessor missing'));
      }
    }
  }

  #classify(state: WorldState, request: EditRequest): Decision {
    const {head} = state;
    const {predecessor} = request;
    const next: Decision = {kind: state.applying === null ? 'apply' : 'wait'};
    if (predecessor.kind === 'revision') {
      if (revisionEquals(predecessor.revision, head.revision)) return next;
      // A client that is ahead of the service is waiting for edits this region has not seen.
      if (compareRevisions(predecessor.revision, head.revision) > 0) return {kind: 'hold'};
      return {kind: 'reject', reason: `the world has moved past revision ${formatRevision(predecessor.revision)}`};
    }
    if (head.latestEditId === predecessor.editId) return next;
    if (state.applied.has(predecessor.editId)) {
      return {kind: 'reject', reason: `predecessor ${predecessor.editId} is no longer the world's latest edit`};
    }
    const recorded = state.outcomes.get(predecessor.editId);
    if (recorded !== undefined && recorded.outcome.status === 'rejected') {
      return {kind: 'reject', reason: `predecessor ${predecessor.editId} was rejected`};
    }
    return {kind: 'hold'};
  }

  /** True when what a held edit waits for is here, and only has to be decided. */
  #isComing(state: WorldState, {request: {editId, predecessor}}: WaitingEdit): boolean {
    const {applying, waiting} = state;
    // Any edit that applies can bring the world to the revision.
    if (predecessor.kind === 'revision') {
      return applying !== null || waiting.some(({request}) => this.#classify(state, request).kind === 'apply');
    }
    // An edit that names itself, or a ring of them, waits for nothing that will ever be decided.
    const seen = new Set([editId]);
    let wanted = predecessor.editId;
    while (applying?.request.editId !== wanted) {
      if (seen.has(wanted)) return false;
      seen.add(wanted);
      const before = waiting.find(({request}) => request.editId === wanted);
      if (before === undefined) return false;
      // Its own turn has come, or it is not in a chain and has a time of its own to run out.
      if (before.request.predecessor.kind === 'revision') return true;
      if (this.#classify(state, before.request).kind !== 'hold') return true;
      wanted = before.request.predecessor.editId;
    }
    return true;
  }

  /** Has an edit worked out, and decides what waits for it afterwards. */
  #start(state: WorldState, entry: WaitingEdit): void {
    state.applying = entry;
    const {world, edits} = state;
    const planet = {planetId: world.planetId, descriptor: world.descriptor};
    this.#apply(planet, entry.request.operation, edits)
      .then(
        applied => {
          // The world was deleted, or the service is stopping, and the edit has had its answer.
          if (state.applying !== entry) return;
          state.applying = null;
          entry.resolve(
            applied.ok ? this.#commit(state, entry.request, applied.result) : reject(state, entry.request, applied.reason),
          );
        },
        (error: unknown) => {
          if (state.applying !== entry) return;
          state.applying = null;
          entry.reject(error instanceof Error ? error : new Error(String(error)));
        },
      )
      .finally(() => this.#decide(state));
  }

  #commit(state: WorldState, request: EditRequest, result: EditResult): SubmitResult {
    const {epoch, sequence} = state.head.revision;
    const revision: Revision = {epoch, sequence: sequence + 1};
    const {editId, schemaVersion, operation} = request;
    const {bricks, fluidBricks, patches} = result;
    const applied: AppliedEdit = {editId, revision, schemaVersion, operation, bricks, fluidBricks, patches};
    // A fluid body is named by the revision of the edit that made it (BUILD_PLAN.md, "Stable identifiers").
    state.edits = withEdit(state.edits, operation, result, formatRevision(revision));
    const indexChanges = recordEdit(state, applied);
    state.head = {revision, latestEditId: editId};
    for (const listener of this.#listeners) {
      listener({worldId: state.world.worldId, revision, changes: indexChanges});
    }
    return {
      outcome: {status: 'applied', revision},
      worldRevision: revision,
      indexChanges,
      applied,
      edited: editedState(state),
      duplicate: false,
    };
  }
}

/** Takes every edit that is not decided out of a world. */
function takeUndecided(state: WorldState): WaitingEdit[] {
  const entries = state.waiting.splice(0);
  if (state.applying !== null) entries.unshift(state.applying);
  state.applying = null;
  for (const {timer} of entries) clearTimeout(timer);
  return entries;
}

function reject(state: WorldState, request: EditRequest, reason: string): SubmitResult {
  const outcome: EditOutcome = {status: 'rejected', reason};
  // A rejection is recorded, so a retry of it returns the same answer and a chain after it is
  // rejected too.
  state.outcomes.set(request.editId, {outcome, schemaVersion: request.schemaVersion});
  return unchanged(state, outcome);
}

function retry(state: WorldState, reason: string): SubmitResult {
  // Nothing is recorded: the client may send the same edit again with the same id.
  return unchanged(state, {status: 'retry', reason});
}
