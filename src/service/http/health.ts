import {DEV_SEED, selfTest} from '@planet/core';
import {PROTOCOL_VERSION} from '@planet/protocol';
import {NO_STORE, type ServiceContext} from './context.ts';

export type HealthAudience = {
  /** True when everyone who can ask is the developer, because sign-in is not configured. */
  readonly detailed: boolean;
  readonly signedIn: boolean;
  /** Whether the debug modes may be used: see `debugAllowed`. */
  readonly debugAllowed: boolean;
};

/**
 * `GET /health` — liveness, and for a developer the runtime and what the pool and the cache are
 * doing.
 *
 * With sign-in configured anyone on the internet can ask, and how much the service is used is not
 * theirs to know: they get the status alone. The viewer of someone signed in also gets what it reads:
 * whether it may use its debug modes, and how many workers there are.
 *
 * A runtime that fails the self-test still serves data it already has, so it is degraded rather
 * than down: it answers /health and refuses every job.
 */
export function handleHealth(context: ServiceContext, audience: HealthAudience): Response {
  const ready = selfTest();
  const debug = {allowed: audience.debugAllowed};
  const answer = {status: ready.ok ? 'ok' : 'degraded', protocolVersion: PROTOCOL_VERSION};
  if (!audience.detailed) {
    const forViewer = {workers: {size: context.pool.size}, debug};
    return Response.json(audience.signedIn ? {...answer, ...forViewer} : answer, {headers: NO_STORE});
  }
  return Response.json({
    ...answer,
    selftest: ready,
    service: 'planetary-geology',
    runtime: {bun: Bun.version, arch: process.arch},
    devSeed: DEV_SEED,
    workers: {size: context.pool.size, busy: context.pool.busy, queued: context.pool.queueDepth},
    cache: {entries: context.products.cache.size, bytes: context.products.cache.bytes},
    refinements: context.products.refinements,
    planets: [...context.planets],
    worlds: context.worlds.size,
    debug,
  });
}
