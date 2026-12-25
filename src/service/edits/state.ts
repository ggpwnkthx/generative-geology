// What one world's edit state is made of.
//
// BUILD_PLAN.md, "Stable identifiers": a world has a head — its current revision and latest edit id
// — an ordered log of applied edits, and an edited-product index that can be rebuilt from the
// revisions stored with the edits. Sprint 03 keeps all of it in memory, on purpose: the key algebra
// is exercised before it is frozen, and sprints 20 and 21 replace the store, not the semantics.
import type {BrickId, PlanetDescriptor, ProfileName} from '@planet/core';
import type {
  DigOperation,
  EditOperation,
  EditOutcome,
  EditRequest,
  IndexChange,
  Revision,
} from '@planet/protocol';

/** A world: an in-memory record of a planet, who owns it, and the edits made to it. */
export type World = {
  readonly worldId: string;
  /** The only user who may reach the world. Merging two accounts replaces the record, never edits it. */
  readonly ownerId: string;
  readonly descriptor: PlanetDescriptor;
  /** The hash of the descriptor; many worlds may share one planetId. */
  readonly planetId: string;
  readonly profile: ProfileName;
  /** True for a `dev` world: disposable, never exported, never shared. */
  readonly dev: boolean;
};

/** One applied edit, as the log keeps it. */
export type AppliedEdit = {
  readonly editId: string;
  readonly revision: Revision;
  /** Preserved, so a log, a checkpoint or an export can say which schema wrote it. */
  readonly schemaVersion: number;
  readonly operation: EditOperation;
};

/** The outcome recorded against (worldId, editId), which a retry returns unchanged. */
export type RecordedOutcome = {
  readonly outcome: EditOutcome;
  readonly schemaVersion: number;
};

/** The edits that touched one brick, in application order. */
export type BrickEdits = {
  revision: Revision;
  readonly operations: DigOperation[];
};

/** A fluid body: its bricks, its resting level, and the revision of the edit that set them. */
export type FluidBody = {
  readonly body: string;
  readonly level: number;
  readonly bricks: readonly BrickId[];
  readonly revision: Revision;
};

/** One dig as the log keeps it, with the bricks it changed. */
export type DigRecord = {
  readonly revision: Revision;
  readonly operation: DigOperation;
  readonly bricks: readonly BrickId[];
};

/**
 * A world and the edits in it at one moment, which is what a product is generated from.
 *
 * The live `WorldState` is one too. An edit replaces its log and its bodies instead of changing
 * them, so whoever keeps the two keeps the world as it was.
 */
export type EditedState = {
  readonly world: World;
  /** Every dig, in application order, with the bricks it changed. */
  readonly digLog: readonly DigRecord[];
  /** Fluid bodies by id. */
  readonly fluids: ReadonlyMap<string, FluidBody>;
};

/** An edit that arrived before its predecessor and is being held briefly. */
export type PendingEdit = {
  readonly request: EditRequest;
  readonly resolve: (result: SubmitResult) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
};

/** What one edit request ended as, and what it changed. */
export type SubmitResult = {
  readonly outcome: EditOutcome;
  /** The world head after the request, whether or not it applied the edit. */
  readonly worldRevision: Revision;
  /** The index changes this request made; empty when it applied nothing. */
  readonly indexChanges: readonly IndexChange[];
  /** The bricks the edit touched, which is where rebuilt products are looked for. */
  readonly touchedBricks: readonly BrickId[];
  /**
   * The edits in the world after the request, whether or not it applied one.
   *
   * Rebuilt products are generated from these. More edits may apply before that is done, and a
   * product keyed by this edit's revision must not hold what they changed.
   */
  readonly edited: EditedState;
  /** True when the request returned an outcome that was already recorded, and applied nothing. */
  readonly duplicate: boolean;
};

/** Everything one world holds. */
export type WorldState = {
  /** Replaced when the world changes owner. */
  world: World;
  /** The world head: new sequence numbers come only from here. */
  head: {revision: Revision; latestEditId: string | null};
  /** Applied edits by id. */
  readonly applied: Map<string, AppliedEdit>;
  /** Recorded outcomes by edit id — the retry records. */
  readonly outcomes: Map<string, RecordedOutcome>;
  /** Edited bricks by canonical key. */
  readonly bricks: Map<string, BrickEdits>;
  /** Fluid bodies by id. Replaced by an edit, never changed in place: see `EditedState`. */
  fluids: ReadonlyMap<string, FluidBody>;
  /** Every dig, in application order, with the bricks it changed. Replaced, as `fluids` is. */
  digLog: readonly DigRecord[];
  /** Edits waiting for a predecessor that has not arrived. */
  readonly pending: PendingEdit[];
};

/**
 * The edited state one product reads, in the order it must be applied.
 *
 * The core knows nothing about worlds, edit ids or revisions; the service supplies this and does
 * the bookkeeping itself (BUILD_PLAN.md, "Geology API").
 */
export type ProductEdits = {
  /** Every dig whose changed bricks intersect the product's read set, in application order. */
  readonly digs: readonly DigOperation[];
  /** Every fluid body the product reads, ordered by id so the order cannot depend on scheduling. */
  readonly fluids: readonly {
    readonly body: string;
    readonly level: number;
    readonly bricks: readonly BrickId[];
  }[];
};
