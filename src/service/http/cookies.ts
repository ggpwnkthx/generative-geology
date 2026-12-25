// The two cookies the service sets.
//
// research/04-hosting-and-identity.md, "Session rules": both are Secure and HttpOnly, for the whole
// site and no other (`__Host-` makes the browser insist on that), and hold a random id only. The
// session cookie is Strict. The login attempt's is Lax, because the redirect that brings it back
// begins on the provider's site.

export const SESSION_COOKIE = '__Host-planet-session';
export const ATTEMPT_COOKIE = '__Host-planet-login';

/** The value of a cookie the request carries, or null. */
export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

function cookie(name: string, value: string, sameSite: 'Strict' | 'Lax', maxAgeMs: number): string {
  const maxAge = Math.max(0, Math.ceil(maxAgeMs / 1000));
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=${sameSite}`;
}

export function sessionCookie(id: string, maxAgeMs: number): string {
  return cookie(SESSION_COOKIE, id, 'Strict', maxAgeMs);
}

export function attemptCookie(id: string, maxAgeMs: number): string {
  return cookie(ATTEMPT_COOKIE, id, 'Lax', maxAgeMs);
}

export function clearedSessionCookie(): string {
  return cookie(SESSION_COOKIE, '', 'Strict', 0);
}

export function clearedAttemptCookie(): string {
  return cookie(ATTEMPT_COOKIE, '', 'Lax', 0);
}
