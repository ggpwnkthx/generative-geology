import {afterEach, describe, expect, test} from 'bun:test';
import {DEV_SEED} from '@planet/core';
import {
  DEFAULT_HOST,
  DEFAULT_MAX_QUEUE,
  DEFAULT_PORT,
  isLoopback,
  loadConfig,
  parseJobRequest,
  QueueFullError,
  createJobRunner,
  startService,
  WorkerPool,
  type JobOutcome,
  type JobRequest,
  type Service,
  type ServiceConfig,
} from '@planet/service';
import {handleJobSubmit} from '../../src/service/http/jobs.ts';

/** Runs a job in this process, as a worker would. */
const runJob = createJobRunner([]);

const JOB: JobRequest = {kind: 'placeholder.checksum', seed: DEV_SEED, samples: 5_000};

const running: Service[] = [];
function start(overrides: Partial<ServiceConfig> = {}): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 8, ...overrides});
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

async function postJob(service: Service, body: unknown): Promise<Response> {
  return fetch(`${service.url}/jobs`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('service smoke', () => {
  test('serves its health', async () => {
    const service = start();
    const response = await fetch(`${service.url}/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const health = (await response.json()) as {
      status: string;
      runtime: {bun: string; arch: string};
      devSeed: string;
      workers: {size: number; busy: number; queued: number};
    };
    expect(health.status).toBe('ok');
    expect(health.runtime.bun).toBe(Bun.version);
    expect(health.runtime.arch).toBe(process.arch);
    expect(health.devSeed).toBe(DEV_SEED);
    expect(health.workers).toEqual({size: 2, busy: 0, queued: 0});
  });

  test('runs one job on the worker pool and returns its result', async () => {
    const service = start();
    const response = await postJob(service, JOB);
    expect(response.status).toBe(200);
    const {outcome} = (await response.json()) as {outcome: JobOutcome};
    expect(outcome).toEqual(runJob(JOB));
    expect(outcome.ok).toBe(true);
  });

  test('the same job gives the same result in a worker and in-process, at any pool size', async () => {
    const expected = runJob(JOB);
    for (const workers of [1, 4]) {
      const service = start({workers, maxQueue: 64});
      const outcomes = await Promise.all(
        Array.from({length: 24}, () => postJob(service, JOB).then(r => r.json() as Promise<{outcome: JobOutcome}>)),
      );
      expect(outcomes.map(({outcome}) => outcome)).toEqual(Array.from({length: 24}, () => expected));
    }
  });

  test('a different seed or sample count gives a different checksum', () => {
    const other = runJob({kind: 'placeholder.checksum', seed: `${DEV_SEED}-2`, samples: 5_000});
    const shorter = runJob({...JOB, samples: 4_999});
    expect(other).not.toEqual(runJob(JOB));
    expect(shorter).not.toEqual(runJob(JOB));
  });

  test('an invalid seed is the job’s failure, not the service’s', async () => {
    const service = start();
    const response = await postJob(service, {...JOB, seed: 'bad \ud800 seed'});
    expect(response.status).toBe(422);
    const {outcome} = (await response.json()) as {outcome: JobOutcome};
    expect(outcome.ok).toBe(false);
  });
});

describe('service protocol', () => {
  test('rejects a malformed submission without running anything', async () => {
    const service = start();
    for (const body of ['not json', '[]', 'null', {}, {kind: 'nope'}, {...JOB, samples: -1}, {...JOB, samples: 1.5}, {...JOB, seed: 7}]) {
      const response = await postJob(service, body);
      expect(response.status).toBe(400);
    }
  });

  test('defaults the seed and sample count', () => {
    expect(parseJobRequest({kind: 'placeholder.checksum'})).toEqual({
      kind: 'placeholder.checksum',
      seed: DEV_SEED,
      samples: 1_000,
    });
  });

  test('answers unknown routes and methods', async () => {
    const service = start();
    expect((await fetch(`${service.url}/nope`)).status).toBe(404);
    expect((await fetch(`${service.url}/jobs`)).status).toBe(405);
    expect((await fetch(`${service.url}/jobs`)).headers.get('allow')).toBe('POST');
    expect((await fetch(`${service.url}/health`, {method: 'POST'})).status).toBe(405);
  });

  test('a full queue answers 503 and records no outcome', async () => {
    const full = {run: () => Promise.reject(new QueueFullError('queue is full'))} as unknown as WorkerPool;
    const response = await handleJobSubmit(
      new Request('http://127.0.0.1/jobs', {method: 'POST', body: JSON.stringify(JOB)}),
      full,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({error: 'queue is full'});
  });

  test('refuses a non-loopback address', () => {
    expect(() => startService({host: '0.0.0.0', port: 0, workers: 1, maxQueue: 1})).toThrow(/loopback/);
    expect(() => startService({host: '192.168.1.10', port: 0, workers: 1, maxQueue: 1})).toThrow(/loopback/);
    expect(isLoopback('127.0.0.1')).toBe(true);
    expect(isLoopback('::1')).toBe(true);
    expect(isLoopback('0.0.0.0')).toBe(false);
  });

  test('stops listening and terminates the workers', async () => {
    const service = start();
    const {url} = service;
    await service.stop();
    running.splice(running.indexOf(service), 1);
    expect(fetch(`${url}/health`)).rejects.toThrow();
    expect(service.pool.run(JOB)).rejects.toThrow(/closed/);
  });
});

describe('configuration', () => {
  test('defaults to a loopback address', () => {
    const config = loadConfig({}, 8);
    expect(config.host).toBe(DEFAULT_HOST);
    expect(config.port).toBe(DEFAULT_PORT);
    expect(config.workers).toBe(7);
    expect(config.maxQueue).toBe(DEFAULT_MAX_QUEUE);
  });

  test('reads the environment', () => {
    const config = loadConfig({PGS_HOST: '::1', PGS_PORT: '9000', PGS_WORKERS: '3', PGS_MAX_QUEUE: '0'}, 8);
    expect(config).toEqual({host: '::1', port: 9000, workers: 3, maxQueue: 0});
  });

  test.each([
    ['PGS_PORT', 'abc'],
    ['PGS_PORT', '70000'],
    ['PGS_WORKERS', '0'],
    ['PGS_MAX_QUEUE', '-1'],
  ])('rejects %s=%s', (name, value) => {
    expect(() => loadConfig({[name]: value}, 8)).toThrow(name);
  });

  test('keeps at least one worker on a single-core host', () => {
    expect(loadConfig({}, 1).workers).toBe(1);
    expect(loadConfig({}, 0).workers).toBe(1);
  });
});

describe('worker pool', () => {
  test('refuses a job when every worker is busy and the queue is full', async () => {
    const pool = new WorkerPool(1, 0);
    try {
      const first = pool.run(JOB); // Takes the only worker.
      expect(pool.busy).toBe(1);
      expect(pool.run(JOB)).rejects.toBeInstanceOf(QueueFullError);
      expect((await first).ok).toBe(true);
      // The worker is free again, so the next job runs.
      expect((await pool.run(JOB)).ok).toBe(true);
    } finally {
      await pool.close();
    }
  });

  test('queues jobs in order', async () => {
    const pool = new WorkerPool(1, 4);
    try {
      const jobs = [10, 20, 30, 40].map(samples => ({...JOB, samples}));
      const outcomes = await Promise.all(jobs.map(job => pool.run(job)));
      expect(outcomes).toEqual(jobs.map(job => runJob(job)));
      expect(pool.queueDepth).toBe(0);
      expect(pool.busy).toBe(0);
    } finally {
      await pool.close();
    }
  });

  test('closing ends queued and running jobs instead of leaving them hanging', async () => {
    const pool = new WorkerPool(1, 4);
    const outcomes = Promise.all([pool.run(JOB), pool.run(JOB), pool.run(JOB)]);
    await pool.close();
    expect(await outcomes).toEqual([
      {ok: false, error: 'worker pool closed'},
      {ok: false, error: 'worker pool closed'},
      {ok: false, error: 'worker pool closed'},
    ]);
    await pool.close(); // Closing twice is harmless.
  });

  test('rejects a nonsensical size', () => {
    expect(() => new WorkerPool(0, 1)).toThrow(/positive integer/);
    expect(() => new WorkerPool(1, -1)).toThrow(/non-negative integer/);
  });
});
