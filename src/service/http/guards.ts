// What is checked about a request before anything looks at what it asks for: which machine it comes
// from, and that a page on another site did not send it.
import {HEADERS} from '@planet/protocol';
import {canonicalAddress, isLoopback, type ServiceConfig} from '../config.ts';

/** True when the service accepts requests from this peer. */
export function peerAllowed(peer: string | null, config: ServiceConfig): boolean {
  if (config.proxyAddresses === undefined || config.proxyAddresses.length === 0) return true;
  const address = peer === null ? null : canonicalAddress(peer);
  return address !== null && config.proxyAddresses.some(proxy => canonicalAddress(proxy) === address);
}

/**
 * The address the request really comes from, or null when that cannot be known.
 *
 * `X-Forwarded-For` is believed only from a listed proxy. Each proxy appends the address it saw, so
 * the list is read from the right, past the service's own proxies; anything further left is the
 * client's claim. A forwarded header from anyone else means there is a proxy the service was not
 * told about, and then the peer is not the client either.
 */
export function clientAddress(peer: string | null, headers: Headers, config: ServiceConfig): string | null {
  const address = peer === null ? null : canonicalAddress(peer);
  const forwarded = headers.get('x-forwarded-for');
  const proxies = new Set((config.proxyAddresses ?? []).map(canonicalAddress));
  if (address === null || !proxies.has(address)) return forwarded === null ? address : null;
  if (forwarded === null) return null;
  for (const entry of forwarded.split(',').reverse()) {
    const hop = canonicalAddress(entry);
    if (hop === null || !proxies.has(hop)) return hop;
  }
  return null;
}

/**
 * True when the debug modes may be used: the developer is on the service's own machine.
 *
 * With sign-in, everyone's connection comes from the proxy, which may well be on this machine, so
 * the address it forwards decides.
 */
export function debugAllowed(peer: string | null, headers: Headers, config: ServiceConfig): boolean {
  const address =
    config.signIn !== undefined ? clientAddress(peer, headers, config) : peer === null ? null : canonicalAddress(peer);
  return address !== null && isLoopback(address);
}

/**
 * True when a request that changes something came from this application's own pages.
 *
 * research/04-hosting-and-identity.md, "Session rules": a custom header and a matching Origin on
 * every POST, because SameSite alone is not a complete defense. Without sign-in there is no public
 * origin to match and command-line tools send neither, so only what a browser itself marks as
 * coming from another site is refused.
 */
export function fromOwnPages(request: Request, config: ServiceConfig): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  if (config.signIn === undefined) return request.headers.get('sec-fetch-site') !== 'cross-site';
  return (
    request.headers.get(HEADERS.request) === '1' && request.headers.get('origin') === config.signIn.publicOrigin
  );
}
