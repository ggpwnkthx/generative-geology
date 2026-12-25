// Who may reach a world: its owner, and nobody else.
//
// BUILD_PLAN.md, "Service protocol": every request is authorized against the signed-in user and the
// world it names, and the check comes before any cache lookup. There is one answer for a world that
// does not exist, one that belongs to someone else and one that was deleted, so this function has
// one too: null. It deliberately does not say which.
import type {WorldState} from '../edits/state.ts';
import type {WorldStore} from '../edits/world.ts';
import type {TombstoneStore} from '../persistence/tombstones.ts';

export type User = {readonly id: string};

/** The state of the world if this user may use it, and null in every other case. */
export type Authorize = (user: User, worldId: string) => WorldState | null;

export function createAuthorize(worlds: WorldStore, tombstones: TombstoneStore): Authorize {
  return (user, worldId) => {
    // The tombstone is asked first, so that it wins even if the world's state came back.
    if (tombstones.has(worldId)) return null;
    const state = worlds.find(worldId);
    if (state === undefined || state.world.ownerId !== user.id) return null;
    return state;
  };
}
