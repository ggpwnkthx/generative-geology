import {DEV_SEED, selfTest} from '@planet/core';
import type {WorkerPool} from '../workers/pool.ts';

/** `GET /health` — liveness, the runtime the service is on, and what the pool is doing. */
export function handleHealth(pool: WorkerPool): Response {
  const ready = selfTest();
  return Response.json({
    // A runtime that fails the self-test still serves data it already has, so it is degraded
    // rather than down: it answers /health and refuses every job.
    status: ready.ok ? 'ok' : 'degraded',
    selftest: ready,
    service: 'planetary-geology',
    runtime: {bun: Bun.version, arch: process.arch},
    devSeed: DEV_SEED,
    workers: {size: pool.size, busy: pool.busy, queued: pool.queueDepth},
  });
}
