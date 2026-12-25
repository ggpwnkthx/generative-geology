// Deleting a world, and how many worlds a user is counted as having.
//
// research/04-hosting-and-identity.md, "Deleting a world": owner-only, and it leaves a tombstone. A
// resent edit finds no world to apply to, and because the tombstone still counts, deleting is not a
// way to create worlds without limit.
import type {WorldStore} from '../edits/world.ts';
import type {EventHub} from '../events/hub.ts';
import type {TombstoneStore} from '../persistence/tombstones.ts';
import type {Authorize, User} from './authorize.ts';

export type WorldDeletion = {
  readonly authorize: Authorize;
  readonly worlds: WorldStore;
  readonly tombstones: TombstoneStore;
  readonly hub: EventHub;
};

/** Deletes a world its owner names. False when there is no such world for this user. */
export function deleteWorld(user: User, worldId: string, {authorize, worlds, tombstones, hub}: WorldDeletion): boolean {
  if (authorize(user, worldId) === null) return false;
  // The tombstone comes first: from here on nothing can reach the world, whatever is still running.
  tombstones.add({worldId, ownerId: user.id, deletedAt: Date.now()});
  worlds.remove(worldId);
  hub.closeWorld(worldId);
  return true;
}

/** The worlds that count against a user's cap: those they have, and those deleted but not purged. */
export function worldTotal(userId: string, worlds: WorldStore, tombstones: TombstoneStore): number {
  return worlds.ownedBy(userId).length + tombstones.countFor(userId);
}
