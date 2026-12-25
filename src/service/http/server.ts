import type {Server} from 'bun';
import {PROTOCOL_VERSION} from '@planet/protocol';
import {assertLoopback, isLoopback, type ServiceConfig} from '../config.ts';
import {WorldStore} from '../edits/world.ts';
import {EventHub} from '../events/hub.ts';
import {ProductCache} from '../products/cache.ts';
import {ProductService} from '../products/service.ts';
import {WorkerPool} from '../workers/pool.ts';
import {DEFAULT_KEEP_ALIVE_MS, methodNotAllowed, notFound, type ServiceContext} from './context.ts';
import {handleEditPost} from './edits.ts';
import {handleEvents} from './events.ts';
import {handleHealth} from './health.ts';
import {handleJobSubmit} from './jobs.ts';
import {handleProductGet} from './products.ts';
import {handleCreateWorld, handleExportWorld, handleGetWorld} from './worlds.ts';

/** Largest request body the service accepts. Edits and world creations are small. */
const MAX_BODY_BYTES = 64 * 1024;

/** Bun's own default, spelled out because the event stream has to be exempt from it. */
const DEFAULT_IDLE_TIMEOUT_SECONDS = 10;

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
};

export type Service = {
  /** Base URL of the running service, for example `http://127.0.0.1:8787`. */
  readonly url: string;
  readonly port: number;
  readonly pool: WorkerPool;
  readonly worlds: WorldStore;
  readonly products: ProductService;
  readonly hub: EventHub;
  /** Stops accepting connections, closes open ones and terminates the workers. */
  stop(): Promise<void>;
};

export function startService(config: ServiceConfig, options: ServiceOptions = {}): Service {
  assertLoopback(config.host);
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
  const context: ServiceContext = {
    config,
    pool,
    worlds,
    products,
    hub,
    eventsKeepAliveMs: options.eventsKeepAliveMs ?? DEFAULT_KEEP_ALIVE_MS,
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
    error: error => Response.json({error: error.message}, {status: 500}),
  });
  const port = server.port ?? config.port;
  const host = config.host.includes(':') ? `[${config.host}]` : config.host;
  return {
    url: `http://${host}:${port}`,
    port,
    pool,
    worlds,
    products,
    hub,
    async stop() {
      worlds.close();
      await server.stop(true);
      await pool.close();
    },
  };
}

/** True when the request came from this machine, which is what the debug modes require. */
function debugAllowed(request: Request, server: {requestIP(request: Request): {address: string} | null}): boolean {
  const remote = server.requestIP(request);
  if (remote === null) return false;
  // An IPv4 client on a dual-stack socket arrives as ::ffff:127.0.0.1.
  const address = remote.address.startsWith('::ffff:') ? remote.address.slice('::ffff:'.length) : remote.address;
  return isLoopback(address);
}

function route(
  request: Request,
  context: ServiceContext,
  server: Server<undefined>,
): Promise<Response> | Response {
  const {pathname} = new URL(request.url);
  if (pathname === '/health') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return handleHealth(context, debugAllowed(request, server));
  }
  if (pathname === '/jobs') {
    return request.method === 'POST' ? handleJobSubmit(request, context.pool) : methodNotAllowed('POST');
  }
  if (pathname === '/worlds') {
    return request.method === 'POST' ? handleCreateWorld(request, context) : methodNotAllowed('POST');
  }
  if (pathname.startsWith('/worlds/')) {
    const [, , rawWorldId, action] = pathname.split('/');
    if (rawWorldId === undefined || rawWorldId === '') return notFound();
    const worldId = decodeURIComponent(rawWorldId);
    if (action === undefined) {
      return request.method === 'GET' ? handleGetWorld(worldId, context) : methodNotAllowed('GET');
    }
    if (action === 'export') {
      return request.method === 'GET' ? handleExportWorld(worldId, context) : methodNotAllowed('GET');
    }
    return notFound();
  }
  if (pathname === '/products') {
    return request.method === 'GET' ? handleProductGet(request, context) : methodNotAllowed('GET');
  }
  if (pathname === '/edits') {
    return request.method === 'POST' ? handleEditPost(request, context) : methodNotAllowed('POST');
  }
  if (pathname === '/events') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const response = handleEvents(request, context);
    // A stream says nothing while its world is quiet, and the idle timeout comes before the first
    // keep-alive. Only a stream that opened is exempt: the exemption outlasts the response, and a
    // refused request hands its connection back to be used again.
    if (response.ok) server.timeout(request, 0);
    return response;
  }
  return notFound();
}
