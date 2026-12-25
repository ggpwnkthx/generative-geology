import type {Server} from 'bun';
import type {ProfileName} from '@planet/core';
import {EDIT_SCHEMAS, isId, PROTOCOL_VERSION, type EditSchemas} from '@planet/protocol';
import {createAuthorize} from '../auth/authorize.ts';
import {worldTotal} from '../auth/delete.ts';
import {openOperatorSocket} from '../auth/operator.ts';
import {SignIn, type SignInOptions} from '../auth/sign-in.ts';
import {assertListenAddress, type ServiceConfig} from '../config.ts';
import {WorldStore} from '../edits/world.ts';
import {EventHub} from '../events/hub.ts';
import {LoginLimits} from '../limits/addresses.ts';
import {monotonicClock, type Clock} from '../limits/bucket.ts';
import {resolveLimits} from '../limits/config.ts';
import {LimitError} from '../limits/error.ts';
import {StoredBytes} from '../limits/storage.ts';
import {UserLimits} from '../limits/users.ts';
import {Generator} from '../jobs/generator.ts';
import {MemoryTombstoneStore, type TombstoneStore} from '../persistence/tombstones.ts';
import {readWorldFile, WorldFile} from '../persistence/world-file.ts';
import {planetDataHash, readPlanetData} from '../planets.ts';
import {ProductCache} from '../products/cache.ts';
import {ProductService} from '../products/service.ts';
import {WorkerPool} from '../workers/pool.ts';
import {handleAuth, identify} from './auth.ts';
import {handleCavities} from './cavities.ts';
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
import {clientAddress, debugAllowed, fromOwnPages, peerAllowed} from './guards.ts';
import {handleHealth} from './health.ts';
import {handleJobSubmit} from './jobs.ts';
import {tooManyRequests, whileSignedIn} from './limits.ts';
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
  /** How many bytes of refinements are kept. */
  readonly refinementBytes?: number;
  /** How long sessions and login attempts last. */
  readonly signIn?: SignInOptions;
  /** The clock the limits refill by. */
  readonly limitsClock?: Clock;
  /** The edit schema versions to accept, for a test that needs one that does not exist. */
  readonly editSchemas?: EditSchemas;
};

export type Service = {
  /** Base URL of the running service, for example `http://127.0.0.1:8787`. */
  readonly url: string;
  readonly port: number;
  readonly pool: WorkerPool;
  readonly worlds: WorldStore;
  readonly products: ProductService;
  readonly generator: Generator;
  readonly hub: EventHub;
  /** The accounts, invitations and sessions, or null without sign-in. */
  readonly signIn: SignIn | null;
  readonly tombstones: TombstoneStore;
  readonly limits: UserLimits;
  readonly loginLimits: LoginLimits;
  readonly storedBytes: StoredBytes;
  /** The worlds that count against a user's cap: live ones, and deleted ones not yet purged. */
  worldTotal(userId: string): number;
  /** Stops accepting connections, closes open ones and terminates the workers. */
  stop(): Promise<void>;
};

export function startService(config: ServiceConfig, options: ServiceOptions = {}): Service {
  assertListenAddress(config);
  // Everything that is read is read before anything is started, so that nothing is left running when
  // it cannot be used.
  const planets = config.planetData === undefined ? [] : [readPlanetData(config.planetData)];
  const planetHashes = new Map<ProfileName, string>(planets.map(data => [data.profile, planetDataHash(data)]));
  const saved = config.worldFile === undefined ? null : readWorldFile(config.worldFile, planetHashes);

  const pool = new WorkerPool(config.workers, config.maxQueue, planets);
  const generator = new Generator(pool, options.refinementBytes);
  const worlds = new WorldStore((planet, operation, edits) => generator.edit(planet, operation, edits), options.holdMs);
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
  const products = new ProductService(generator, cache, hub);
  const tombstones = new MemoryTombstoneStore();
  const signIn = config.signIn === undefined ? null : new SignIn(config.signIn, worlds, tombstones, options.signIn);
  // The viewer creates a world each time it is loaded without one, and none is ever purged, so a cap
  // on worlds would soon stop a developer's service. Every other limit holds for them too.
  const limits = resolveLimits(signIn === null ? {worlds: Number.POSITIVE_INFINITY, ...config.limits} : config.limits);
  const clock = options.limitsClock ?? monotonicClock;
  const userLimits = new UserLimits(limits, clock);
  const loginLimits = new LoginLimits(limits, clock);
  const storedBytes = new StoredBytes(worlds);
  for (const {state, storedBytes: bytes} of saved?.worlds ?? []) {
    worlds.restore(state);
    storedBytes.restore(state, bytes);
  }
  for (const tombstone of saved?.tombstones ?? []) tombstones.add(tombstone);
  const worldFile =
    config.worldFile === undefined ? null : new WorldFile(config.worldFile, planetHashes, {worlds, tombstones, storedBytes});
  const context: ServiceContext = {
    config,
    pool,
    worlds,
    products,
    planets: new Set(planetHashes.keys()),
    worldFile,
    hub,
    eventsKeepAliveMs: options.eventsKeepAliveMs ?? DEFAULT_KEEP_ALIVE_MS,
    signIn,
    authorize: createAuthorize(worlds, tombstones),
    tombstones,
    limits: userLimits,
    loginLimits,
    storedBytes,
    editSchemas: options.editSchemas ?? EDIT_SCHEMAS,
  };

  // The handler needs the server to read the caller's address and to exempt event streams from the
  // idle timeout. The annotation breaks the cycle TypeScript would otherwise see between the
  // handler and the server it belongs to.
  const server: Server<undefined> = Bun.serve({
    hostname: config.host,
    port: config.port,
    maxRequestBodySize: MAX_BODY_BYTES,
    idleTimeout: options.idleTimeoutSeconds ?? DEFAULT_IDLE_TIMEOUT_SECONDS,
    fetch: async (request: Request): Promise<Response> => {
      try {
        return await route(request, context, server);
      } catch (error) {
        if (error instanceof LimitError) return tooManyRequests(error);
        throw error;
      }
    },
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
    generator,
    hub,
    signIn,
    tombstones,
    limits: userLimits,
    loginLimits,
    storedBytes,
    worldTotal: userId => worldTotal(userId, worlds, tombstones),
    async stop() {
      worlds.close();
      signIn?.close();
      await operator?.stop();
      await server.stop(true);
      await pool.close();
      worldFile?.save();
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
    return handleHealth(context, {
      detailed: context.signIn === null,
      signedIn: identify(request, context.signIn) !== null,
      debugAllowed: debugAllowed(peer, request.headers, context.config),
    });
  }
  if (pathname.startsWith('/auth/')) {
    // Merging two accounts gives worlds another owner.
    if (pathname === '/auth/link/confirm') context.worldFile?.changed();
    return handleAuth(request, context, clientAddress(peer, request.headers, context.config));
  }

  // Everything below is somebody's. Being nobody is answered before the request is looked at, so
  // that no answer depends on a world and nothing is ever generated for it.
  const caller = identify(request, context.signIn);
  if (caller === null) return signInRequired();
  const {user} = caller;
  // Before anything is read or looked up, because that is work too. It is the same for every world,
  // the user's own or not, so being refused here says nothing about the one that was named.
  context.limits.request(user.id);

  if (pathname === '/jobs') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return whileSignedIn(request, caller, context, signal =>
      handleJobSubmit(request, context.pool, {
        signal,
        takeSlot: () => context.limits.job(user.id, `job:${crypto.randomUUID()}`, signal),
      }),
    );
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
    if (action === 'cavities') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return whileSignedIn(request, caller, context, signal => handleCavities(request, worldId, context, user, signal));
    }
    return notFound();
  }
  if (pathname === '/products') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return whileSignedIn(request, caller, context, signal => handleProductGet(request, context, user, signal));
  }
  if (pathname === '/edits') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return whileSignedIn(request, caller, context, signal => handleEditPost(request, context, user, signal));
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
