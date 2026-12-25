// Sign-in: the stores, the issuer, and the steps that join them.
//
// research/04-hosting-and-identity.md, "Sign-in flow". The HTTP side — cookies, status codes, what a
// body looks like — is http/auth.ts; this decides what happens.
import type {SignInConfig} from '../config.ts';
import type {WorldStore} from '../edits/world.ts';
import type {TombstoneStore} from '../persistence/tombstones.ts';
import {MemoryAccountStore, type AccountStore, type VerifiedLogin} from './accounts.ts';
import {MemoryAttemptStore, type AttemptPurpose, type AttemptStore, type LoginAttempt} from './attempts.ts';
import type {User} from './authorize.ts';
import {MemoryInvitationStore, type InvitationStore} from './invitations.ts';
import type {LinkingStores} from './linking.ts';
import {newLoginSecrets, OidcClient} from './oidc.ts';
import {hashSecret} from './random.ts';
import {returnAddress} from './return-address.ts';
import {MemorySessionStore, type Session, type SessionStore} from './sessions.ts';

/** How recent the sign-in must be to change which logins an account has. */
export const DEFAULT_RECENT_SIGN_IN_MS = 10 * 60 * 1000;

/** Durations a test shortens. */
export type SignInOptions = {
  readonly sessionIdleMs?: number;
  readonly sessionAbsoluteMs?: number;
  readonly attemptTtlMs?: number;
  readonly recentSignInMs?: number;
};

/** Who a request comes from: a user, and the session that says so. */
export type Caller = {
  readonly user: User;
  /** Null only for the development user, who has no session. */
  readonly session: Session | null;
};

/** The fixed user of a service without sign-in, which listens on the loopback address only. */
export const DEVELOPMENT_CALLER: Caller = {user: {id: 'development-user'}, session: null};

/** How a callback ended. */
export type CallbackResult =
  | {readonly kind: 'signed-in'; readonly sessionId: string; readonly returnTo: string}
  | {readonly kind: 'link-pending'; readonly returnTo: string}
  /** Nobody has this login and no usable invitation came with it, so nothing was created. */
  | {readonly kind: 'needs-invitation'}
  /** The callback belongs to no attempt of this browser. */
  | {readonly kind: 'unknown-attempt'};

export class SignIn {
  readonly publicOrigin: string;
  readonly sessionAbsoluteMs: number | undefined;
  readonly accounts: AccountStore = new MemoryAccountStore();
  readonly invitations: InvitationStore = new MemoryInvitationStore();
  readonly sessions: SessionStore;
  readonly attempts: AttemptStore;
  readonly linking: LinkingStores;
  readonly #oidc: OidcClient;
  readonly #recentSignInMs: number;

  constructor(config: SignInConfig, worlds: WorldStore, tombstones: TombstoneStore, options: SignInOptions = {}) {
    this.publicOrigin = config.publicOrigin;
    this.sessionAbsoluteMs = options.sessionAbsoluteMs;
    this.sessions = new MemorySessionStore(options.sessionIdleMs, options.sessionAbsoluteMs);
    this.attempts = new MemoryAttemptStore(options.attemptTtlMs);
    this.linking = {
      accounts: this.accounts,
      sessions: this.sessions,
      invitations: this.invitations,
      worlds,
      tombstones,
    };
    this.#oidc = new OidcClient(config);
    this.#recentSignInMs = options.recentSignInMs ?? DEFAULT_RECENT_SIGN_IN_MS;
  }

  /** True when the session began recently enough to change the account's logins. */
  isRecent(session: Session): boolean {
    return Date.now() - session.signedInAt <= this.#recentSignInMs;
  }

  /** Starts a sign-in. The invitation is only hashed here; the callback decides whether it is good. */
  startSignIn(options: {
    readonly returnTo: unknown;
    readonly invitation: string | null;
    readonly current: Session | null;
  }): Promise<{attempt: LoginAttempt; redirect: string}> {
    return this.#start(options.returnTo, {
      kind: 'sign-in',
      invitationHash: options.invitation === null ? null : hashSecret(options.invitation),
      replacesSession: options.current?.key ?? null,
    });
  }

  /** Starts linking a second login to the session's user. The caller has checked `isRecent`. */
  startLink(session: Session, returnTo: unknown): Promise<{attempt: LoginAttempt; redirect: string}> {
    return this.#start(returnTo, {kind: 'link', userId: session.userId, sessionKey: session.key});
  }

  async #start(returnTo: unknown, purpose: AttemptPurpose): Promise<{attempt: LoginAttempt; redirect: string}> {
    const secrets = newLoginSecrets();
    const redirect = await this.#oidc.authorizationUrl(secrets);
    const attempt = this.attempts.create({
      ...secrets,
      purpose,
      returnTo: returnAddress(returnTo, this.publicOrigin),
    });
    return {attempt, redirect};
  }

  /**
   * Finishes what the browser was sent away for.
   *
   * The session cookie plays no part, because the browser may have withheld it. The attempt is
   * marked before the first wait, so two callbacks with the same code cannot both go on. A callback
   * with another state does not mark it: any page can send a browser here, and must not be able to
   * spoil a sign-in that is under way.
   */
  async finish(attemptId: string | null, callbackQuery: string): Promise<CallbackResult> {
    const attempt = attemptId === null ? null : this.attempts.find(attemptId);
    if (attempt === null || attempt.redeemed) return {kind: 'unknown-attempt'};
    if (new URLSearchParams(callbackQuery).get('state') !== attempt.state) return {kind: 'unknown-attempt'};
    attempt.redeemed = true;

    let login: VerifiedLogin;
    try {
      login = await this.#oidc.redeem(callbackQuery, attempt);
    } catch (error) {
      this.attempts.delete(attempt.id);
      throw error;
    }

    const {purpose, returnTo} = attempt;
    if (purpose.kind === 'link') {
      attempt.pending = login;
      return {kind: 'link-pending', returnTo};
    }
    this.attempts.delete(attempt.id);
    const userId = this.#userFor(login, purpose.invitationHash);
    if (userId === null) return {kind: 'needs-invitation'};
    if (purpose.replacesSession !== null) this.sessions.end(purpose.replacesSession);
    return {kind: 'signed-in', sessionId: this.sessions.create(userId).id, returnTo};
  }

  /**
   * The user a login belongs to, created if an invitation allows it.
   *
   * One synchronous step: two callbacks with one invitation reach this one after the other, and the
   * second finds it used. An invitation is not used up by someone who has an account already.
   */
  #userFor(login: VerifiedLogin, invitationHash: string | null): string | null {
    const existing = this.accounts.findLogin(login.issuer, login.subject);
    if (existing !== null) return existing.userId;
    const userId = crypto.randomUUID();
    if (invitationHash === null || !this.invitations.use(invitationHash, userId)) return null;
    this.accounts.createUser(userId);
    this.accounts.addLogin(userId, login);
    return userId;
  }

  /** The login waiting for this session's confirmation, or null. */
  pendingLink(attemptId: string | null, session: Session): {attempt: LoginAttempt; login: VerifiedLogin} | null {
    const attempt = attemptId === null ? null : this.attempts.find(attemptId);
    if (attempt === null || attempt.purpose.kind !== 'link' || attempt.pending === null) return null;
    if (attempt.purpose.sessionKey !== session.key || attempt.purpose.userId !== session.userId) return null;
    return {attempt, login: attempt.pending};
  }

  close(): void {
    this.sessions.close();
  }
}
