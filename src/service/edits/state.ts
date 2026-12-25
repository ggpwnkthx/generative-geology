// What one world's edit state is made of.
//
// BUILD_PLAN.md, "Stable identifiers": a world has a head — its current revision and latest edit id
// — an ordered log of applied edits, and an edited-product index that can be rebuilt from the
// revisions stored with the edits. All of it is in memory; sprints 20 and 21 replace the store, not
// the semantics.
import type {BrickId, PatchId, PlanetDescriptor, ProfileName, VolumeEdits} from '@planet/core';
import type {EditOperation, EditOutcome, EditRequest, EditedProduct, IndexChange, Revision} from '@planet/protocol';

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

/** One applied edit, as the log keeps it, with what it changed. */
export type AppliedEdit = {
  readonly editId: string;
  readonly revision: Revision;
  /** Preserved, so a log, a checkpoint or an export can say which schema wrote it. */
  readonly schemaVersion: number;
  readonly operation: EditOperation;
  /** The bricks whose rock it took. */
  readonly bricks: readonly BrickId[];
  /** The bricks in which fluid came, went or moved. They can be far from the others. */
  readonly fluidBricks: readonly BrickId[];
  /** The patches, of every level, on which it opened the ground. */
  readonly patches: readonly PatchId[];
};

/** The outcome recorded against (worldId, editId), which a retry returns unchanged. */
export type RecordedOutcome = {
  readonly outcome: EditOutcome;
  readonly schemaVersion: number;
};

/** The digs that changed one brick. */
export type DugBrick = {
  readonly brick: BrickId;
  /** Of the newest of them. */
  readonly revision: Revision;
  /** Their positions in the world's digs, ascending. */
  readonly digs: number[];
};

/**
 * A world and the edits in it at one moment, which is what a product is generated from.
 *
 * An edit replaces `edits` and only adds to the maps, so whoever keeps this keeps the world as it
 * was: a position past the end of `edits.digs` is a dig of a later edit.
 */
export type EditedState = {
  readonly world: World;
  /** Every dig in application order, and the fluid bodies they left. */
  readonly edits: VolumeEdits;
  /** Dug bricks by canonical key. */
  readonly bricks: ReadonlyMap<string, DugBrick>;
  /** The positions of the digs that opened each patch, by the text of its identity. */
  readonly patches: ReadonlyMap<string, readonly number[]>;
  /** The positions of the digs that changed each brick, its rock or its fluid, by canonical key. */
  readonly changes: ReadonlyMap<string, readonly number[]>;
};

/** An edit that has not been decided: it waits for its predecessor, or for its turn. */
export type WaitingEdit = {
  readonly request: EditRequest;
  readonly resolve: (result: SubmitResult) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  /** True once it has been held for as long as an edit is held for a predecessor that never came. */
  overdue: boolean;
};

/** What one edit request ended as, and what it changed. */
export type SubmitResult = {
  readonly outcome: EditOutcome;
  /** The world head after the request, whether or not it applied the edit. */
  readonly worldRevision: Revision;
  /** The index changes this request made; empty when it applied nothing. */
  readonly indexChanges: readonly IndexChange[];
  /** The edit this request applied, or null. */
  readonly applied: AppliedEdit | null;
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
  /** Applied edits by id, in the order they were applied. */
  readonly applied: Map<string, AppliedEdit>;
  /** Recorded outcomes by edit id — the retry records. */
  readonly outcomes: Map<string, RecordedOutcome>;
  /** Replaced by an edit, never changed in place: see `EditedState`. */
  edits: VolumeEdits;
  readonly bricks: Map<string, DugBrick>;
  readonly patches: Map<string, number[]>;
  readonly changes: Map<string, number[]>;
  /** The edited products by the text of their identity. Only `recordEdit` writes to it. */
  readonly products: Map<string, EditedProduct>;
  /** Edits that have arrived and are not decided, in the order they came. */
  readonly waiting: WaitingEdit[];
  /** The one edit that is being applied. The world has no other head until it is done. */
  applying: WaitingEdit | null;
};
