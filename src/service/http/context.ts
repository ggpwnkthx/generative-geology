// What every HTTP handler is given, and the responses they share.
import {PROTOCOL_VERSION, HEADERS} from '@planet/protocol';
import type {ServiceConfig} from '../config.ts';
import type {World} from '../edits/state.ts';
import type {WorldStore} from '../edits/world.ts';
import type {EventHub} from '../events/hub.ts';
import type {ProductService} from '../products/service.ts';
import type {WorkerPool} from '../workers/pool.ts';

/** How often an idle event stream sends a keep-alive message. */
export const DEFAULT_KEEP_ALIVE_MS = 20_000;

export type ServiceContext = {
  readonly config: ServiceConfig;
  readonly pool: WorkerPool;
  readonly worlds: WorldStore;
  readonly products: ProductService;
  readonly hub: EventHub;
  readonly eventsKeepAliveMs: number;
};

/** A JSON error body with the protocol version every message carries. */
export function jsonError(message: string, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(
    {protocolVersion: PROTOCOL_VERSION, error: message},
    {status, headers: {[HEADERS.protocolVersion]: PROTOCOL_VERSION, ...headers}},
  );
}

export function badRequest(message: string): Response {
  return jsonError(message, 400);
}

export function notFound(message = 'not found'): Response {
  return jsonError(message, 404);
}

export function methodNotAllowed(allowed: string): Response {
  return jsonError('method not allowed', 405, {allow: allowed});
}

/**
 * The headers every world-scoped response carries.
 *
 * The profile label is on every one of them: a `dev` world must never be read as a `release`
 * world, and a figure measured on one must never be attributed to the other. World-scoped
 * responses are `private, no-store`, because the browser's own cache is consulted before any
 * request reaches the service and could otherwise serve one user's product to another.
 */
export function worldHeaders(world: World): Record<string, string> {
  return {
    [HEADERS.protocolVersion]: PROTOCOL_VERSION,
    [HEADERS.profile]: world.profile,
    [HEADERS.planetId]: world.planetId,
    'cache-control': 'private, no-store',
  };
}
