// Service configuration. The service reads it from the environment; tests pass it explicitly.
import {isIP} from 'node:net';
import {DEFAULT_LIMITS, type Limits} from './limits/config.ts';

/** How users sign in: the OpenID Connect issuer, this service's client there, and its own address. */
export type SignInConfig = {
  /** The issuer's address, exactly as it appears in its tokens. */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The origin browsers see, for example `https://play.example.com`. */
  publicOrigin: string;
};

export type ServiceConfig = {
  /** Address to listen on. Without sign-in this must be a loopback address. */
  host: string;
  /** TCP port. 0 lets the operating system pick a free one. */
  port: number;
  /** Number of workers in the pool. */
  workers: number;
  /** Jobs that may wait for a free worker before a submission is refused. */
  maxQueue: number;
  /** Absent when sign-in is not configured: then there is one fixed development user. */
  signIn?: SignInConfig;
  /** When given, the only addresses requests, and forwarded-address headers, are accepted from. */
  proxyAddresses?: readonly string[];
  /** Unix socket on which an operator creates invitations. Without it nobody can be invited. */
  operatorSocket?: string;
  /**
   * A directory with a `snapshot.json` and a `drainage.json`: the planet that worlds of the snapshot's
   * profile are on. Without it worlds can be created, but nothing of them generated.
   */
  planetData?: string;
  /** A file the worlds are kept in between runs. Without it they last as long as the service runs. */
  worldFile?: string;
  /** The limits that differ from the defaults. */
  limits?: Partial<Limits>;
};

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8787;
export const DEFAULT_MAX_QUEUE = 64;
export const DEFAULT_CLIENT_ID = 'planet-service';
export const MAX_WORKERS = 16;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK_HOSTS.has(host);
}

/**
 * Without sign-in configured, the service listens only on the local machine and refuses any other
 * address (BUILD_PLAN.md, "Service protocol").
 */
export function assertLoopback(host: string): void {
  if (!isLoopback(host)) {
    throw new Error(
      `refusing to listen on ${host}: without sign-in configured the service accepts only loopback addresses`,
    );
  }
}

/**
 * Refuses an address the service would not be safe on.
 *
 * With sign-in it may listen where others can reach it, but only the proxy may do so: it terminates
 * TLS and its forwarded address is trusted. Without a list there is nothing to tell the proxy by.
 */
export function assertListenAddress(config: ServiceConfig): void {
  if (config.signIn === undefined) {
    assertLoopback(config.host);
  } else if (!isLoopback(config.host) && (config.proxyAddresses ?? []).length === 0) {
    throw new Error(
      `refusing to listen on ${config.host}: set PGS_PROXY_ADDRESSES to the proxy that may reach the service`,
    );
  }
}

/**
 * The canonical text of an IP address, or null when it is not one.
 *
 * An IPv4 client on a dual-stack socket arrives as ::ffff:127.0.0.1, and one IPv6 address has many
 * spellings, so addresses are compared only in this form.
 */
export function canonicalAddress(address: string): string | null {
  const text = address.trim();
  if (isIP(text) === 4) return text;
  if (isIP(text) !== 6 || text.includes('%')) return null;
  const canonical = new URL(`http://[${text}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (mapped === null) return canonical;
  const high = parseInt(mapped[1]!, 16);
  const low = parseInt(mapped[2]!, 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  hardwareConcurrency: number = navigator.hardwareConcurrency,
): ServiceConfig {
  const signIn = readSignIn(env);
  const proxyAddresses = readProxyAddresses(env);
  const operatorSocket = readText(env, 'PGS_OPERATOR_SOCKET');
  const planetData = readText(env, 'PGS_PLANET_DATA');
  const worldFile = readText(env, 'PGS_WORLD_FILE');
  const limits = readLimits(env);
  return {
    host: env['PGS_HOST'] ?? DEFAULT_HOST,
    port: readInteger(env, 'PGS_PORT', DEFAULT_PORT, 0, 65535),
    workers: readInteger(env, 'PGS_WORKERS', defaultWorkers(hardwareConcurrency), 1, MAX_WORKERS),
    maxQueue: readInteger(env, 'PGS_MAX_QUEUE', DEFAULT_MAX_QUEUE, 0, 4096),
    ...(signIn === undefined ? {} : {signIn}),
    ...(proxyAddresses === undefined ? {} : {proxyAddresses}),
    ...(operatorSocket === undefined ? {} : {operatorSocket}),
    ...(planetData === undefined ? {} : {planetData}),
    ...(worldFile === undefined ? {} : {worldFile}),
    ...(Object.keys(limits).length === 0 ? {} : {limits}),
  };
}

/** The variable that sets a limit: `requestsPerSecond` is `PGS_LIMIT_REQUESTS_PER_SECOND`. */
export function limitVariable(name: string): string {
  return `PGS_LIMIT_${name.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`;
}

function readLimits(env: Record<string, string | undefined>): Partial<Limits> {
  const limits: Partial<Record<keyof Limits, number>> = {};
  for (const name of Object.keys(DEFAULT_LIMITS) as (keyof Limits)[]) {
    const variable = limitVariable(name);
    if (readText(env, variable) === undefined) continue;
    limits[name] = readInteger(env, variable, DEFAULT_LIMITS[name], 1, Number.MAX_SAFE_INTEGER);
  }
  return limits;
}

function readText(env: Record<string, string | undefined>, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Sign-in is configured as a whole or not at all. Half a configuration is a mistake, and taking it
 * for "no sign-in" would start the service with everyone as the development user.
 */
function readSignIn(env: Record<string, string | undefined>): SignInConfig | undefined {
  const issuer = readText(env, 'PGS_OIDC_ISSUER');
  const clientId = readText(env, 'PGS_OIDC_CLIENT_ID');
  const clientSecret = readText(env, 'PGS_OIDC_CLIENT_SECRET');
  const publicOrigin = readText(env, 'PGS_PUBLIC_ORIGIN');
  if ([issuer, clientId, clientSecret, publicOrigin].every(value => value === undefined)) return undefined;
  if (issuer === undefined) throw new Error('sign-in is partly configured: PGS_OIDC_ISSUER is missing');
  if (clientSecret === undefined) throw new Error('sign-in is partly configured: PGS_OIDC_CLIENT_SECRET is missing');
  if (publicOrigin === undefined) throw new Error('sign-in is partly configured: PGS_PUBLIC_ORIGIN is missing');
  readSecureUrl('PGS_OIDC_ISSUER', issuer);
  if (readSecureUrl('PGS_PUBLIC_ORIGIN', publicOrigin).origin !== publicOrigin) {
    throw new Error('PGS_PUBLIC_ORIGIN must be an origin only, like https://play.example.com');
  }
  return {issuer, clientId: clientId ?? DEFAULT_CLIENT_ID, clientSecret, publicOrigin};
}

/** An https address, or an http one on this machine for development. */
function readSecureUrl(name: string, text: string): URL {
  const url = URL.canParse(text) ? new URL(text) : null;
  const loopback = url !== null && isLoopback(url.hostname.replace(/^\[(.*)\]$/, '$1'));
  if (url === null || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) {
    throw new Error(`${name} must be an https address`);
  }
  return url;
}

function readProxyAddresses(env: Record<string, string | undefined>): readonly string[] | undefined {
  const text = readText(env, 'PGS_PROXY_ADDRESSES');
  if (text === undefined) return undefined;
  return text.split(',').map(entry => {
    const address = canonicalAddress(entry);
    if (address === null) throw new Error(`PGS_PROXY_ADDRESSES must list IP addresses, got "${entry.trim()}"`);
    return address;
  });
}

function defaultWorkers(hardwareConcurrency: number): number {
  // Leave one core for the HTTP loop and cap the pool: the pool is for the request path, and a
  // larger default only hides a cost problem. Sprint 12 measures the right size.
  const available = Number.isFinite(hardwareConcurrency) ? Math.floor(hardwareConcurrency) : 2;
  return Math.min(8, Math.max(1, available - 1));
}

function readInteger(
  env: Record<string, string | undefined>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, got "${raw}"`);
  }
  return value;
}
