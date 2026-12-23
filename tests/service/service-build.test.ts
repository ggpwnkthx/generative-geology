// The deployable bundle must work, not only build: the worker is a second entry point and the
// server has to find it. This test builds into a temporary directory, runs the bundle as its own
// process and uses it as a client would.
import {afterEach, describe, expect, test} from 'bun:test';
import {spawn, type ChildProcess} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DEV_SEED} from '@planet/core';
import {runJob, type JobOutcome, type JobRequest} from '@planet/service';
import {buildService} from '../../tools/bundle/service.ts';

const JOB: JobRequest = {kind: 'placeholder.checksum', seed: DEV_SEED, samples: 5_000};

const outdirs: string[] = [];
const children: ChildProcess[] = [];

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  for (const dir of outdirs.splice(0)) rmSync(dir, {recursive: true, force: true});
});

/** Starts the bundle on a free port and resolves once it prints the URL it listens on. */
function startBundle(outdir: string): Promise<{child: ChildProcess; url: string}> {
  const child = spawn(process.execPath, [join(outdir, 'main.js')], {
    env: {...process.env, PGS_PORT: '0', PGS_WORKERS: '2'},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolvePromise, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`bundle did not start: ${output}`)), 10_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
      const match = /service listening on (\S+)/.exec(output);
      if (match !== null) {
        clearTimeout(timer);
        resolvePromise({child, url: match[1]!});
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`bundle exited with ${String(code)}: ${output}`));
    });
  });
}

describe('service bundle', () => {
  test('the built service serves health and runs a job on its bundled worker', async () => {
    const outdir = mkdtempSync(join(tmpdir(), 'service-build-'));
    outdirs.push(outdir);
    const outputs = await buildService(outdir);
    expect(outputs.map(path => path.slice(outdir.length + 1)).sort()).toEqual(['job-worker.js', 'main.js']);

    const {child, url} = await startBundle(outdir);
    const health = (await (await fetch(`${url}/health`)).json()) as {status: string; workers: {size: number}};
    expect(health.status).toBe('ok');
    expect(health.workers.size).toBe(2);

    const response = await fetch(`${url}/jobs`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(JOB),
    });
    expect(response.status).toBe(200);
    const {outcome} = (await response.json()) as {outcome: JobOutcome};
    expect(outcome).toEqual(runJob(JOB));

    // A signal must stop it cleanly, which is how the host will stop it.
    const exit = new Promise<number | null>(resolveExit => child.on('exit', code => resolveExit(code)));
    child.kill('SIGTERM');
    expect(await exit).toBe(0);
  }, 30_000);
});
