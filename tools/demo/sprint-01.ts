#!/usr/bin/env bun
// The sprint 01 demo, in one command: `bun run demo`.
//
// Starts the service on a free loopback port, reads its health, runs one job through the worker
// pool, and checks the pool's answer against the same job run in-process. It prints what it found
// and exits non-zero if anything disagrees. The viewer is a separate process (`bun run
// dev:viewer`); this demo checks that its production build exists.

import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {DEV_SEED} from '@planet/core';
import {createJobRunner, loadConfig, startService, type JobRequest, type JobOutcome} from '@planet/service';

const job: JobRequest = {kind: 'placeholder.checksum', seed: DEV_SEED, samples: 100_000};

const service = startService({...loadConfig(), port: 0});
try {
  const health = (await (await fetch(`${service.url}/health`)).json()) as {
    status: string;
    runtime: {bun: string; arch: string};
    devSeed: string;
    workers: {size: number};
  };
  console.log(`service   ${service.url}`);
  console.log(`runtime   bun ${health.runtime.bun} on ${health.runtime.arch}`);
  console.log(`health    ${health.status}, ${health.workers.size} workers, seed "${health.devSeed}"`);

  const response = await fetch(`${service.url}/jobs`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(job),
  });
  const {outcome} = (await response.json()) as {outcome: JobOutcome};
  const direct = createJobRunner([])(job);

  console.log(`job       ${job.kind}, ${job.samples} samples`);
  console.log(`worker    ${JSON.stringify(outcome)}`);
  console.log(`in-process ${JSON.stringify(direct)}`);

  const viewerBuild = resolve(import.meta.dir, '../../dist/viewer/index.html');
  console.log(`viewer    ${existsSync(viewerBuild) ? 'built (dist/viewer)' : 'not built yet (bun run build)'}`);

  if (JSON.stringify(outcome) !== JSON.stringify(direct)) {
    console.error('the worker pool and the in-process run disagree');
    process.exitCode = 1;
  } else {
    console.log('the worker pool and the in-process run agree');
  }
} finally {
  await service.stop();
}
