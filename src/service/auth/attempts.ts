// Login attempts: what the service remembers between sending a browser to the issuer and its return.
//
// research/04-hosting-and-identity.md, "Linking accounts": the callback ends a redirect chain that
// began on another site, so the browser may withhold the Strict session cookie. Everything the
// callback needs is therefore here, under a random id that a Lax cookie carries. An attempt expires
// after 10 minutes and its callback works once.
import type {VerifiedLogin} from './accounts.ts';
import {randomSecret} from './random.ts';

export const DEFAULT_ATTEMPT_TTL_MS = 10 * 60 * 1000;

/**
 * How many attempts are kept. Anyone can start one without signing in, so the number has to be
 * bounded; beyond it the oldest is forgotten and that sign-in starts again.
 */
export const MAX_ATTEMPTS = 10_000;

/** What an attempt is for. A link names the session that started it, which alone may confirm it. */
export type AttemptPurpose =
  | {
      readonly kind: 'sign-in';
      /** The hash of the invitation code, if one was given. */
      readonly invitationHash: string | null;
      /** The session the browser had when it started, which the new one replaces. */
      readonly replacesSession: string | null;
    }
  | {readonly kind: 'link'; readonly userId: string; readonly sessionKey: string};

export type LoginAttempt = {
  readonly id: string;
  readonly purpose: AttemptPurpose;
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  /** Where the browser goes afterwards: an absolute address within the application. */
  readonly returnTo: string;
  readonly expiresAt: number;
  /** True once a callback has been accepted for it. */
  redeemed: boolean;
  /** For a link: the second login, verified and waiting for confirmation. */
  pending: VerifiedLogin | null;
};

export type NewAttempt = Pick<LoginAttempt, 'purpose' | 'state' | 'nonce' | 'codeVerifier' | 'returnTo'>;

export interface AttemptStore {
  create(attempt: NewAttempt): LoginAttempt;
  find(id: string): LoginAttempt | null;
  delete(id: string): void;
}

export class MemoryAttemptStore implements AttemptStore {
  /** In order of creation, which is also the order they expire in. */
  readonly #attempts = new Map<string, LoginAttempt>();
  readonly #ttlMs: number;

  constructor(ttlMs: number = DEFAULT_ATTEMPT_TTL_MS) {
    this.#ttlMs = ttlMs;
  }

  create(attempt: NewAttempt): LoginAttempt {
    const now = Date.now();
    for (const [id, oldest] of this.#attempts) {
      if (oldest.expiresAt > now && this.#attempts.size < MAX_ATTEMPTS) break;
      this.#attempts.delete(id);
    }
    const created: LoginAttempt = {
      ...attempt,
      id: randomSecret(),
      expiresAt: now + this.#ttlMs,
      redeemed: false,
      pending: null,
    };
    this.#attempts.set(created.id, created);
    return created;
  }

  find(id: string): LoginAttempt | null {
    const attempt = this.#attempts.get(id);
    if (attempt === undefined) return null;
    if (attempt.expiresAt > Date.now()) return attempt;
    this.#attempts.delete(id);
    return null;
  }

  delete(id: string): void {
    this.#attempts.delete(id);
  }
}
