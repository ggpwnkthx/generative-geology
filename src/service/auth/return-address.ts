// Where a browser may be sent after signing in: only to an address within the application.

const MAX_RETURN_LENGTH = 2048;

/**
 * The absolute address to return to, or the application's root when the one asked for will not do.
 *
 * The answer always begins with the public origin. Returning only the path would not be enough: the
 * path of `/.//example.org` is `//example.org`, which a browser reads as another host.
 */
export function returnAddress(asked: unknown, publicOrigin: string): string {
  const home = `${publicOrigin}/`;
  if (typeof asked !== 'string' || !asked.startsWith('/') || asked.length > MAX_RETURN_LENGTH) return home;
  let url: URL;
  try {
    url = new URL(asked, home);
  } catch {
    return home;
  }
  if (url.origin !== publicOrigin) return home;
  // Returning to a sign-in address would start another sign-in, or loop.
  if (url.pathname === '/auth' || url.pathname.startsWith('/auth/')) return home;
  return `${publicOrigin}${url.pathname}${url.search}${url.hash}`;
}
