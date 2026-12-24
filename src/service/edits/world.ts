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
// Everything here is in memory. Sprints 20 and 21 replace the store with a database — the world
// head written in the same transaction as each edit, retry records kept for the retry window,
// compaction into brick checkpoints — and none of the semantics above change.
import {describePlanet, normalizeSeed, planetId as planetIdOf, type BrickId, type ProfileName} from '@planet/core';
import {
  compareRevisions,
  INITIAL_REVISION,
  revisionEquals,
  type EditOutcome,
  type EditRequest,
  type Revision,
} from '@planet/protocol';
import {brickKey, bricksChangedByDig} from './dependencies.ts';
import {indexChangesFor} from './index.ts';
import type {SubmitResult, World, WorldState} from './state.ts';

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

type Decision = {kind: 'apply'} | {kind: 'reject'; reason: string} | {kind: 'hold'};

export class WorldStore {
  readonly #states = new Map<string, WorldState>();
  readonly #listeners = new Set<(change: WorldChange) => void>();
  readonly #holdMs: number;

  constructor(holdMs: number = DEFAULT_HOLD_MS) {
    if (!Number.isInteger(holdMs) || holdMs < 0) {
      throw new Error(`hold time must be a non-negative integer, got ${holdMs}`);
    }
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
   * Creates a world from seed text and a profile.
   *
   * The seed is normalized here, once, and the normalized bytes are what the descriptor carries;
   * no generation path normalizes again.
   */
  createWorld(seedText: string, profile: ProfileName): World {
    const seed = normalizeSeed(seedText);
    const descriptor = describePlanet(seed, profile);
    const worldId = crypto.randomUUID();
    const world: World = {
      worldId,
      descriptor,
      planetId: planetIdOf(descriptor),
      profile,
      dev: profile === 'dev',
    };
    this.#states.set(worldId, {
      world,
      head: {revision: INITIAL_REVISION, latestEditId: null},
      applied: new Map(),
      outcomes: new Map(),
      bricks: new Map(),
      fluids: new Map(),
      digLog: [],
      pending: [],
    });
    return world;
  }

  /** The world with this id, or undefined. */
  getWorld(worldId: string): World | undefined {
    return this.#states.get(worldId)?.world;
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
   * the head applies. An edit whose predecessor was applied but is no longer the head, or was
   * itself rejected, is rejected and recorded. An edit whose predecessor has not arrived is held
   * for `holdMs`; if the predecessor arrives in that time the edit applies, and otherwise it is
   * answered with a retryable outcome that is not recorded.
   */
  submit(request: EditRequest): Promise<SubmitResult> {
    const state = this.state(request.worldId);

    // The retry record comes first: a retry must return what the first attempt decided.
    const recorded = state.outcomes.get(request.editId);
    if (recorded !== undefined) {
      return Promise.resolve({
        outcome: recorded.outcome,
        worldRevision: state.head.revision,
        indexChanges: [],
        touchedBricks: [],
        duplicate: true,
      });
    }

    const decision = this.#classify(state, request);
    if (decision.kind === 'apply') {
      const result = this.#apply(state, request);
      this.#drain(state);
      return Promise.resolve(result);
    }
    if (decision.kind === 'reject') return Promise.resolve(this.#reject(state, request, decision.reason));

    return new Promise<SubmitResult>(resolve => {
      const timer = setTimeout(() => {
        const index = state.pending.findIndex(entry => entry.request.editId === request.editId);
        if (index >= 0) state.pending.splice(index, 1);
        resolve(this.#retry(state, 'predecessor missing'));
      }, this.#holdMs);
      state.pending.push({request, resolve, timer});
    });
  }

  /** Answers every held edit and stops the timers. */
  close(): void {
    for (const state of this.#states.values()) {
      for (const entry of state.pending.splice(0)) {
        clearTimeout(entry.timer);
        entry.resolve(this.#retry(state, 'the service is stopping'));
      }
    }
  }

  #classify(state: WorldState, request: EditRequest): Decision {
    const {head} = state;
    const {predecessor} = request;
    if (predecessor.kind === 'revision') {
      if (revisionEquals(predecessor.revision, head.revision)) return {kind: 'apply'};
      // A client that is ahead of the service is waiting for edits this region has not seen.
      if (compareRevisions(predecessor.revision, head.revision) > 0) return {kind: 'hold'};
      return {kind: 'reject', reason: `the world has moved past revision ${predecessor.revision.epoch}.${predecessor.revision.sequence}`};
    }
    if (head.latestEditId === predecessor.editId) return {kind: 'apply'};
    if (state.applied.has(predecessor.editId)) {
      return {kind: 'reject', reason: `predecessor ${predecessor.editId} is no longer the world's latest edit`};
    }
    const recorded = state.outcomes.get(predecessor.editId);
    if (recorded !== undefined && recorded.outcome.status === 'rejected') {
      return {kind: 'reject', reason: `predecessor ${predecessor.editId} was rejected`};
    }
    return {kind: 'hold'};
  }

  #apply(state: WorldState, request: EditRequest): SubmitResult {
    const revision: Revision = {epoch: state.head.revision.epoch, sequence: state.head.revision.sequence + 1};
    const {operation} = request;
    const touched: BrickId[] = [];

    if (operation.kind === 'dig') {
      const parameters = state.world.descriptor.parameters;
      const changed = bricksChangedByDig(operation, parameters.brickVoxels * parameters.voxelMeters);
      for (const brick of changed) {
        const key = brickKey(brick);
        const existing = state.bricks.get(key);
        if (existing === undefined) {
          state.bricks.set(key, {revision, operations: [operation]});
        } else {
          existing.revision = revision;
          existing.operations.push(operation);
        }
        touched.push(brick);
      }
      state.digLog.push({revision, operation, bricks: changed});
    } else {
      state.fluids.set(operation.body, {
        body: operation.body,
        level: operation.level,
        bricks: [...operation.bricks],
        revision,
      });
      touched.push(...operation.bricks);
    }

    const outcome: EditOutcome = {status: 'applied', revision};
    state.applied.set(request.editId, {
      editId: request.editId,
      revision,
      schemaVersion: request.schemaVersion,
      operation,
    });
    state.outcomes.set(request.editId, {outcome, schemaVersion: request.schemaVersion});
    state.head = {revision, latestEditId: request.editId};

    const indexChanges = indexChangesFor(state, touched);
    for (const listener of this.#listeners) {
      listener({worldId: state.world.worldId, revision, changes: indexChanges});
    }
    return {outcome, worldRevision: revision, indexChanges, touchedBricks: touched, duplicate: false};
  }

  #reject(state: WorldState, request: EditRequest, reason: string): SubmitResult {
    const outcome: EditOutcome = {status: 'rejected', reason};
    // A rejection is recorded, so a retry of it returns the same answer and a chain after it is
    // rejected too.
    state.outcomes.set(request.editId, {outcome, schemaVersion: request.schemaVersion});
    return {
      outcome,
      worldRevision: state.head.revision,
      indexChanges: [],
      touchedBricks: [],
      duplicate: false,
    };
  }

  #retry(state: WorldState, reason: string): SubmitResult {
    // Nothing is recorded: the client may send the same edit again with the same id.
    return {
      outcome: {status: 'retry', reason},
      worldRevision: state.head.revision,
      indexChanges: [],
      touchedBricks: [],
      duplicate: false,
    };
  }

  /**
   * Applies or rejects every held edit whose predecessor has now arrived.
   *
   * Held edits are examined in arrival order, and an edit that still has to wait is left alone
   * rather than blocking the ones behind it: an edit can only apply when its predecessor is the
   * head, so nothing can be applied out of order.
   */
  #drain(state: WorldState): void {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (let index = 0; index < state.pending.length; ) {
        const entry = state.pending[index]!;
        const decision = this.#classify(state, entry.request);
        if (decision.kind === 'hold') {
          index++;
          continue;
        }
        state.pending.splice(index, 1);
        clearTimeout(entry.timer);
        progressed = true;
        entry.resolve(
          decision.kind === 'apply'
            ? this.#apply(state, entry.request)
            : this.#reject(state, entry.request, decision.reason),
        );
      }
    }
  }
}
