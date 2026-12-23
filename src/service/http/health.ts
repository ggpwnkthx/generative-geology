import {DEV_SEED} from '@planet/core';
import type {WorkerPool} from '../workers/pool.ts';

/** `GET /health` — liveness, the runtime the service is on, and what the pool is doing. */
export function handleHealth(pool: WorkerPool): Response {
  return Response.json({
    status: 'ok',
    service: 'planetary-geology',
    runtime: {bun: Bun.version, arch: process.arch},
    devSeed: DEV_SEED,
    workers: {size: pool.size, busy: pool.busy, queued: pool.queueDepth},
  });
}
