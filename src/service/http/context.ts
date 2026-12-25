// What every HTTP handler is given, and the responses they share.
import {PROTOCOL_VERSION, HEADERS, type EditSchemas} from '@planet/protocol';
import type {Authorize} from '../auth/authorize.ts';
import type {SignIn} from '../auth/sign-in.ts';
import type {ServiceConfig} from '../config.ts';
import type {ProfileName} from '@planet/core';
import type {World} from '../edits/state.ts';
import type {WorldStore} from '../edits/world.ts';
import type {EventHub} from '../events/hub.ts';
import type {LoginLimits} from '../limits/addresses.ts';
import type {StoredBytes} from '../limits/storage.ts';
import type {UserLimits} from '../limits/users.ts';
import type {TombstoneStore} from '../persistence/tombstones.ts';
import type {WorldFile} from '../persistence/world-file.ts';
import type {ProductService} from '../products/service.ts';
import type {WorkerPool} from '../workers/pool.ts';

/** How often an idle event stream sends a keep-alive message. */
export const DEFAULT_KEEP_ALIVE_MS = 20_000;

export type ServiceContext = {
  readonly config: ServiceConfig;
  readonly pool: WorkerPool;
  readonly worlds: WorldStore;
  readonly products: ProductService;
  /** The profiles this service has planet data for. */
  readonly planets: ReadonlySet<ProfileName>;
  /** Where the worlds are kept between runs, or null. */
  readonly worldFile: WorldFile | null;
  readonly hub: EventHub;
  readonly eventsKeepAliveMs: number;
  /** Null when sign-in is not configured, and every request is the development user's. */
  readonly signIn: SignIn | null;
  /** The one check that lets a user reach a world. Every world-scoped handler calls it first. */
  readonly authorize: Authorize;
  readonly tombstones: TombstoneStore;
  /** What each user may use. Everything but the request rate is asked after `authorize`. */
  readonly limits: UserLimits;
  readonly loginLimits: LoginLimits;
  readonly storedBytes: StoredBytes;
  /** The edit schema versions the service accepts. */
  readonly editSchemas: EditSchemas;
};

/**
 * Keeps a response out of every cache but the browser's memory of the page.
 *
 * BUILD_PLAN.md, "Decisions": the browser's own cache is consulted before any request reaches the
 * service, and could otherwise serve one user's product, or the refusal of it, to another.
 */
export const NO_STORE = {'cache-control': 'private, no-store'} as const;

/** A JSON error body with the protocol version every message carries. */
export function jsonError(message: string, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(
    {protocolVersion: PROTOCOL_VERSION, error: message},
    {status, headers: {[HEADERS.protocolVersion]: PROTOCOL_VERSION, ...NO_STORE, ...headers}},
  );
}

export function badRequest(message: string): Response {
  return jsonError(message, 400);
}

/**
 * The one "not found" there is.
 *
 * A world that does not exist, one that belongs to someone else and a deleted one must be told apart
 * by nobody, so this takes no message: there is nothing a handler could add that would not say more.
 */
export function notFound(): Response {
  return jsonError('not found', 404);
}

/** The request comes from nobody. It names no world, so it says nothing about one. */
export function signInRequired(): Response {
  return jsonError('sign in first', 401);
}

export function forbidden(message: string): Response {
  return jsonError(message, 403);
}

/**
 * 426: the request is written in a version this service does not know, so the page that sent it is out
 * of date. The browser keeps the edit, which it would drop after a 400, until a page that the service
 * understands sends it again.
 *
 * HTTP wants an `Upgrade` header with this status. It is left out: that header names a protocol to
 * switch the connection to, which is not what is out of date, and HTTP/2 and 3 do not allow it.
 */
export function outOfDate(message: string): Response {
  return jsonError(message, 426);
}

/**
 * 501: the service has no planet data for the world's profile, so there is nothing of it to look at or
 * to dig in. It is not a 400, which would make the browser give an edit up.
 */
export function noPlanet(world: World): Response {
  return jsonError(`this service has no planet data for the ${world.profile} profile`, 501, worldHeaders(world));
}

export function methodNotAllowed(allowed: string): Response {
  return jsonError('method not allowed', 405, {allow: allowed});
}

/**
 * The headers every world-scoped response carries.
 *
 * The profile label is on every one of them: a `dev` world must never be read as a `release`
 * world, and a figure measured on one must never be attributed to the other.
 */
export function worldHeaders(world: World): Record<string, string> {
  return {
    [HEADERS.protocolVersion]: PROTOCOL_VERSION,
    [HEADERS.profile]: world.profile,
    [HEADERS.planetId]: world.planetId,
    ...NO_STORE,
  };
}
