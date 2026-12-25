// Linking a second login to an account, merging two accounts, and removing a login.
//
// research/04-hosting-and-identity.md, "Linking accounts" and "Merging accounts". By the time
// anything here runs, the user has a recent session with the first login and has just signed in with
// the second. Neither is enough: nothing changes until they confirm, in the session that started it,
// exactly what they were shown. Email addresses play no part, because the service never sees one.
import type {World} from '../edits/state.ts';
import type {WorldStore} from '../edits/world.ts';
import type {TombstoneStore} from '../persistence/tombstones.ts';
import type {AccountStore, VerifiedLogin} from './accounts.ts';
import type {InvitationStore} from './invitations.ts';
import {hashSecret} from './random.ts';
import type {SessionStore} from './sessions.ts';

export type LinkAction = 'link' | 'merge' | 'already-linked';

/** What the user is asked to confirm. */
export type LinkOffer = {
  readonly action: LinkAction;
  /** Names this offer. A confirmation repeats it, so it cannot confirm something not shown. */
  readonly offer: string;
  /** The provider of the login being linked. */
  readonly connector: string | null;
  /** For a merge: the worlds that will move to the current account. */
  readonly worlds: readonly {readonly worldId: string; readonly planetId: string; readonly profile: string}[];
  /** For a merge: how many deleted worlds move with them, because they still count. */
  readonly deletedWorlds: number;
  /** For a merge: the logins that will move, including the one just used. */
  readonly logins: readonly {readonly connector: string | null; readonly linkedAt: number}[];
};

export type LinkingStores = {
  readonly accounts: AccountStore;
  readonly sessions: SessionStore;
  readonly invitations: InvitationStore;
  readonly worlds: WorldStore;
  readonly tombstones: TombstoneStore;
};

function describeWorld(world: World): LinkOffer['worlds'][number] {
  return {worldId: world.worldId, planetId: world.planetId, profile: world.profile};
}

/** What linking this login to this user would do now. */
export function linkOffer(userId: string, login: VerifiedLogin, stores: LinkingStores): LinkOffer {
  const {accounts, worlds, tombstones} = stores;
  const existing = accounts.findLogin(login.issuer, login.subject);
  const other = existing === null || existing.userId === userId ? null : existing.userId;
  const contents = {
    action: existing === null ? 'link' : other === null ? 'already-linked' : 'merge',
    connector: login.connector,
    worlds: other === null ? [] : worlds.ownedBy(other).map(describeWorld),
    deletedWorlds: other === null ? 0 : tombstones.countFor(other),
    logins: other === null ? [] : accounts.loginsOf(other).map(({connector, linkedAt}) => ({connector, linkedAt})),
  } as const;
  return {...contents, offer: hashSecret(JSON.stringify([userId, login.issuer, login.subject, other, contents]))};
}

export type ConfirmResult = 'done' | 'changed' | 'nothing-to-do';

/**
 * Carries out an offer the user confirmed.
 *
 * `changed` means the offer is no longer what would happen — a world was created in the other
 * account since, or the login was linked elsewhere — and the user has to be shown the new one.
 */
export function confirmLink(
  userId: string,
  login: VerifiedLogin,
  confirmed: {readonly action: unknown; readonly offer: unknown},
  stores: LinkingStores,
): ConfirmResult {
  const current = linkOffer(userId, login, stores);
  if (current.action === 'already-linked') return 'nothing-to-do';
  if (confirmed.offer !== current.offer || confirmed.action !== current.action) return 'changed';
  if (current.action === 'link') {
    stores.accounts.addLogin(userId, login);
    return 'done';
  }
  const other = stores.accounts.findLogin(login.issuer, login.subject)!.userId;
  mergeAccounts(other, userId, stores);
  return 'done';
}

/**
 * Moves everything one user has to another and deletes the first.
 *
 * One synchronous step, so nothing sees half of it; in sprint 21 it is one transaction. The world
 * cap is not looked at: the user keeps every world, and the cap only stops them creating more.
 */
function mergeAccounts(from: string, to: string, stores: LinkingStores): void {
  const {accounts, sessions, invitations, worlds, tombstones} = stores;
  worlds.transfer(from, to);
  tombstones.transfer(from, to);
  invitations.reassign(from, to);
  accounts.moveLogins(from, to);
  sessions.endAll(from);
  accounts.deleteUser(from);
}

export type RemoveResult = 'done' | 'unknown' | 'last-login';

/** Removes a login from its user, unless it is the only way left into the account. */
export function removeLogin(
  userId: string,
  login: {readonly issuer: string; readonly subject: string},
  accounts: AccountStore,
): RemoveResult {
  if (accounts.findLogin(login.issuer, login.subject)?.userId !== userId) return 'unknown';
  if (accounts.loginsOf(userId).length <= 1) return 'last-login';
  accounts.removeLogin(login.issuer, login.subject);
  return 'done';
}
