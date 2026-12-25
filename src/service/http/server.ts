import type {Server} from 'bun';
import {isId, PROTOCOL_VERSION} from '@planet/protocol';
import {createAuthorize} from '../auth/authorize.ts';
import {worldTotal} from '../auth/delete.ts';
import {openOperatorSocket} from '../auth/operator.ts';
import {SignIn, type SignInOptions} from '../auth/sign-in.ts';
import {assertListenAddress, type ServiceConfig} from '../config.ts';
import {WorldStore} from '../edits/world.ts';
import {EventHub} from '../events/hub.ts';
import {MemoryTombstoneStore, type TombstoneStore} from '../persistence/tombstones.ts';
import {ProductCache} from '../products/cache.ts';
import {ProductService} from '../products/service.ts';
import {WorkerPool} from '../workers/pool.ts';
import {handleAuth, identify} from './auth.ts';
import {
  DEFAULT_KEEP_ALIVE_MS,
  forbidden,
  jsonError,
  methodNotAllowed,
  notFound,
  signInRequired,
  type ServiceContext,
} from './context.ts';
import {handleEditPost} from './edits.ts';
import {handleEvents} from './events.ts';
import {debugAllowed, fromOwnPages, peerAllowed} from './guards.ts';
import {handleHealth} from './health.ts';
import {handleJobSubmit} from './jobs.ts';
import {handleProductGet} from './products.ts';
import {handleCreateWorld, handleDeleteWorld, handleExportWorld, handleGetWorld} from './worlds.ts';

/** Largest request body the service accepts. Edits and world creations are small. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Longer than the 60 seconds the proxy keeps a connection to the service, so that the proxy is always
 * the one to close it: a POST sent just as the service closes a connection fails with a 502
 * (research/04-hosting-and-identity.md, "Deployment requirements").
 */
export const DEFAULT_IDLE_TIMEOUT_SECONDS = 180;

export type ServiceOptions = {
  /** How long an edit whose predecessor has not arrived is held. */
  readonly holdMs?: number;
  /** How often an idle event stream sends a keep-alive message. */
  readonly eventsKeepAliveMs?: number;
  /** How long a connection may be silent before it is closed. An open event stream is exempt. */
  readonly idleTimeoutSeconds?: number;
  /** How many products the memory cache holds. */
  readonly cacheEntries?: number;
  /** How many bytes the memory cache holds. */
  readonly cacheBytes?: number;
  /** How long sessions and login attempts last. */
  readonly signIn?: SignInOptions;
};

export type Service = {
  /** Base URL of the running service, for example `http://127.0.0.1:8787`. */
  readonly url: string;
  readonly port: number;
  readonly pool: WorkerPool;
  readonly worlds: WorldStore;
  readonly products: ProductService;
  readonly hub: EventHub;
  /** The accounts, invitations and sessions, or null without sign-in. */
  readonly signIn: SignIn | null;
  readonly tombstones: TombstoneStore;
  /** The worlds that count against a user's cap: live ones, and deleted ones not yet purged. */
  worldTotal(userId: string): number;
  /** Stops accepting connections, closes open ones and terminates the workers. */
  stop(): Promise<void>;
};

export function startService(config: ServiceConfig, options: ServiceOptions = {}): Service {
  assertListenAddress(config);
  const pool = new WorkerPool(config.workers, config.maxQueue);
  const worlds = new WorldStore(options.holdMs);
  const hub = new EventHub();
  // A world's head and index changes are what a stream carries as revision events. The store knows
  // nothing about streams; this is the one place the two are joined.
  worlds.onChange(change => {
    hub.publish(change.worldId, {
      type: 'revision',
      protocolVersion: PROTOCOL_VERSION,
      worldId: change.worldId,
      worldRevision: change.revision,
      changes: change.changes,
    });
  });
  const cache = new ProductCache(options.cacheEntries, options.cacheBytes);
  const products = new ProductService(pool, cache, hub);
  const tombstones = new MemoryTombstoneStore();
  const signIn = config.signIn === undefined ? null : new SignIn(config.signIn, worlds, tombstones, options.signIn);
  const context: ServiceContext = {
    config,
    pool,
    worlds,
    products,
    hub,
    eventsKeepAliveMs: options.eventsKeepAliveMs ?? DEFAULT_KEEP_ALIVE_MS,
    signIn,
    authorize: createAuthorize(worlds, tombstones),
    tombstones,
  };

  // The handler needs the server to read the caller's address and to exempt event streams from the
  // idle timeout. The annotation breaks the cycle TypeScript would otherwise see between the
  // handler and the server it belongs to.
  const server: Server<undefined> = Bun.serve({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: MAX_BODY_BYTES,
    idleTimeout: options.idleTimeoutSeconds ?? DEFAULT_IDLE_TIMEOUT_SECONDS,
    fetch: (request: Request): Promise<Response> | Response => route(request, context, server),
    error: error => {
      // The message can quote what the request held, so the caller is not told it.
      console.error(error);
      return jsonError('internal error', 500);
    },
  });
  const operator =
    signIn === null || config.operatorSocket === undefined
      ? null
      : openOperatorSocket(config.operatorSocket, signIn.invitations);
  const port = server.port ?? config.port;
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    url: `http://${host}:${port}`,
    port,
    pool,
    worlds,
    products,
    hub,
    signIn,
    tombstones,
    worldTotal: userId => worldTotal(userId, worlds, tombstones),
    async stop() {
      worlds.close();
      signIn?.close();
      await operator?.stop();
      await server.stop(true);
      await pool.close();
    },
  };
}

function route(
  request: Request,
  context: ServiceContext,
  server: Server<undefined>,
): Promise<Response> | Response {
  const {pathname} = new URL(request.url);
  const peer = server.requestIP(request)?.address ?? null;
  if (!peerAllowed(peer, context.config)) return forbidden('requests are accepted from the proxy only');
  if (!fromOwnPages(request, context.config)) return forbidden('the request did not come from this application');

  if (pathname === '/health') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return handleHealth(context, debugAllowed(peer, request.headers, context.config));
  }
  if (pathname.startsWith('/auth/')) return handleAuth(request, context);

  // Everything below is somebody's. Being nobody is answered before the request is looked at, so
  // that no answer depends on a world and nothing is ever generated for it.
  const caller = identify(request, context.signIn);
  if (caller === null) return signInRequired();
  const {user} = caller;

  if (pathname === '/jobs') {
    return request.method === 'POST' ? handleJobSubmit(request, context.pool) : methodNotAllowed('POST');
  }
  if (pathname === '/worlds') {
    return request.method === 'POST' ? handleCreateWorld(request, context, user) : methodNotAllowed('POST');
  }
  if (pathname.startsWith('/worlds/')) {
    const [, , worldId, action] = pathname.split('/');
    // No id the service gives out needs escaping, so one that is escaped names no world.
    if (!isId(worldId)) return notFound();
    if (action === undefined) {
      if (request.method === 'GET') return handleGetWorld(worldId, context, user);
      return request.method === 'DELETE' ? handleDeleteWorld(worldId, context, user) : methodNotAllowed('GET, DELETE');
    }
    if (action === 'export') {
      return request.method === 'GET' ? handleExportWorld(worldId, context, user) : methodNotAllowed('GET');
    }
    return notFound();
  }
  if (pathname === '/products') {
    return request.method === 'GET' ? handleProductGet(request, context, user) : methodNotAllowed('GET');
  }
  if (pathname === '/edits') {
    return request.method === 'POST' ? handleEditPost(request, context, user) : methodNotAllowed('POST');
  }
  if (pathname === '/events') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const response = handleEvents(request, context, caller);
    // A stream says nothing while its world is quiet, and the idle timeout comes before the first
    // keep-alive. Only a stream that opened is exempt: the exemption outlasts the response, and a
    // refused request hands its connection back to be used again.
    if (response.ok) server.timeout(request, 0);
    return response;
  }
  return notFound();
}
