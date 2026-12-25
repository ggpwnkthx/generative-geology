// Invitations: until the milestone 10 release, creating an account needs one.
//
// research/04-hosting-and-identity.md, "Invitations": random single-use codes, because someone's
// subject is not known before their first sign-in. The code itself is returned once, to the operator
// who asked for it, and only its hash is kept.
import {hashSecret, randomSecret} from './random.ts';

/** How long an invitation can be used, unless the operator says otherwise. */
export const DEFAULT_INVITATION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export type NewInvitation = {
  /** The code to hand to the invited person. It cannot be read again. */
  readonly code: string;
  readonly expiresAt: number;
};

export interface InvitationStore {
  create(ttlMs?: number): NewInvitation;
  /**
   * Uses an invitation up for a user, in one step.
   *
   * Returns false, and changes nothing, when the code is unknown, expired or already used.
   */
  use(codeHash: string, userId: string): boolean;
  /** Records that the invitations one user used now belong to another, after a merge. */
  reassign(from: string, to: string): void;
}

type Invitation = {readonly expiresAt: number; usedBy: string | null};

export class MemoryInvitationStore implements InvitationStore {
  readonly #invitations = new Map<string, Invitation>();

  create(ttlMs: number = DEFAULT_INVITATION_TTL_MS): NewInvitation {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('an invitation must last for some time');
    const code = randomSecret();
    const expiresAt = Date.now() + ttlMs;
    this.#invitations.set(hashSecret(code), {expiresAt, usedBy: null});
    return {code, expiresAt};
  }

  use(codeHash: string, userId: string): boolean {
    const invitation = this.#invitations.get(codeHash);
    if (invitation === undefined || invitation.usedBy !== null || invitation.expiresAt <= Date.now()) return false;
    invitation.usedBy = userId;
    return true;
  }

  reassign(from: string, to: string): void {
    for (const invitation of this.#invitations.values()) {
      if (invitation.usedBy === from) invitation.usedBy = to;
    }
  }
}
