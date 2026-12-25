// Users and the logins linked to them.
//
// research/04-hosting-and-identity.md, "Linking accounts": the service keeps its own user id and a
// table of linked logins, because one person signing in through two providers arrives with two
// subjects. A login is looked up by issuer plus subject and by nothing else: no email address is
// requested, stored or compared.
//
// In memory until sprint 21. Every method is one synchronous step, and so is every operation built
// from them in sign-in.ts and linking.ts; the durable store has to make each of those operations one
// transaction.

/** What a verified ID token says about who signed in. */
export type VerifiedLogin = {
  readonly issuer: string;
  readonly subject: string;
  /** The provider the login came through, from Dex's `federated:id` scope; null when not told. */
  readonly connector: string | null;
};

export type Login = VerifiedLogin & {
  readonly userId: string;
  readonly linkedAt: number;
};

export interface AccountStore {
  createUser(userId: string): void;
  /** Deletes a user who has no logins left. */
  deleteUser(userId: string): void;
  findLogin(issuer: string, subject: string): Login | null;
  /** A user's logins, in the order they were linked. */
  loginsOf(userId: string): readonly Login[];
  /** Adds a login to a user. The login must not belong to anyone yet. */
  addLogin(userId: string, login: VerifiedLogin): void;
  removeLogin(issuer: string, subject: string): void;
  /** Gives every login of one user to another. */
  moveLogins(from: string, to: string): void;
}

function loginKey(issuer: string, subject: string): string {
  return JSON.stringify([issuer, subject]);
}

export class MemoryAccountStore implements AccountStore {
  readonly #users = new Map<string, {readonly created: number}>();
  readonly #logins = new Map<string, Login>();

  createUser(userId: string): void {
    if (this.#users.has(userId)) throw new Error('the user exists already');
    this.#users.set(userId, {created: Date.now()});
  }

  deleteUser(userId: string): void {
    if (this.loginsOf(userId).length > 0) throw new Error('a user with logins cannot be deleted');
    this.#users.delete(userId);
  }

  findLogin(issuer: string, subject: string): Login | null {
    return this.#logins.get(loginKey(issuer, subject)) ?? null;
  }

  loginsOf(userId: string): readonly Login[] {
    return [...this.#logins.values()].filter(login => login.userId === userId);
  }

  addLogin(userId: string, login: VerifiedLogin): void {
    const key = loginKey(login.issuer, login.subject);
    if (!this.#users.has(userId)) throw new Error('a login needs a user');
    if (this.#logins.has(key)) throw new Error('the login belongs to a user already');
    const {issuer, subject, connector} = login;
    this.#logins.set(key, {issuer, subject, connector, userId, linkedAt: Date.now()});
  }

  removeLogin(issuer: string, subject: string): void {
    this.#logins.delete(loginKey(issuer, subject));
  }

  moveLogins(from: string, to: string): void {
    for (const [key, login] of this.#logins) {
      if (login.userId === from) this.#logins.set(key, {...login, userId: to});
    }
  }
}
