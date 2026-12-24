import {DEV_SEED, selfTest} from '@planet/core';
import {PROTOCOL_VERSION} from '@planet/protocol';
import type {ServiceContext} from './context.ts';

/**
 * `GET /health` — liveness, the runtime the service is on, and what the pool and the cache are
 * doing.
 *
 * A runtime that fails the self-test still serves data it already has, so it is degraded rather
 * than down: it answers /health and refuses every job.
 */
export function handleHealth(context: ServiceContext, debugAllowed: boolean): Response {
  const ready = selfTest();
  return Response.json({
    status: ready.ok ? 'ok' : 'degraded',
    selftest: ready,
    service: 'planetary-geology',
    protocolVersion: PROTOCOL_VERSION,
    runtime: {bun: Bun.version, arch: process.arch},
    devSeed: DEV_SEED,
    workers: {size: context.pool.size, busy: context.pool.busy, queued: context.pool.queueDepth},
    cache: {entries: context.products.cache.size, bytes: context.products.cache.bytes},
    worlds: context.worlds.size,
    // The viewer's debug modes are for the developer: on a loopback connection, or for a signed-in
    // developer once sprint 08 has sign-in. Until then the service listens only on loopback anyway.
    debug: {allowed: debugAllowed},
  });
}
