#!/usr/bin/env bun
// `bun run dev` — start the service and the viewer together, and say where the project is at.
//
// It prints the state of the repository (branch, recorded sprint status, the startup self-test on
// this machine), starts both dev servers with their output prefixed so the two can be told apart,
// waits until the service answers /health, and prints the URL to open and the requests to try.
// Then it runs the repository's checks, which the page shows beside its own against each sprint's
// acceptance items. Ctrl-C stops everything.
//
// The two servers are the ones the README documents separately, `bun run dev:service` and
// `bun run dev:viewer`. This runs them together and adds only the checks: the service still
// reads its configuration from the environment, and the viewer still proxies /api to it.

import {spawnSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {createConnection} from 'node:net';
import {join, resolve} from 'node:path';
import {SELFTEST_HASH, selfTest} from '@planet/core';
import {parsePlan, readySprints, type Plan, type Sprint} from '../src/viewer/checks/plan.ts';
import {startHostChecks} from './checks/host.ts';

const REPO_ROOT = resolve(import.meta.dir, '..');
const SPRINTS_DIR = join(REPO_ROOT, 'sprints');
const VIEWER_DIR = join(REPO_ROOT, 'src', 'viewer');

const HOST = process.env['PGS_HOST'] ?? '127.0.0.1';
const PORT = Number(process.env['PGS_PORT'] ?? 8787);
const HEALTH_URL = `http://${HOST}:${PORT}/health`;
const DEFAULT_VIEWER_URL = 'http://localhost:5173/';
const READY_TIMEOUT_MS = 30_000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

// ---------------------------------------------------------------------------------------------
// Where the project is at
// ---------------------------------------------------------------------------------------------

function git(args: string[]): string {
  const result = spawnSync('git', args, {cwd: REPO_ROOT, encoding: 'utf8'});
  return result.status === 0 ? result.stdout.trim() : '';
}

/** The plan, read from the files that own it, so the summary cannot drift from them. */
function readPlan(): Plan {
  const names = readdirSync(SPRINTS_DIR).filter(name => name.endsWith('.md'));
  const files = Object.fromEntries(names.map(name => [name, readFileSync(join(SPRINTS_DIR, name), 'utf8')]));
  return parsePlan(files['README.md'] ?? '', files);
}

function printStatus(): void {
  console.log('where the project is at');

  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const sha = git(['rev-parse', '--short', 'HEAD']);
  if (branch === '' || sha === '') {
    console.log('  repo       not a git checkout');
  } else {
    const dirty = git(['status', '--porcelain']).length > 0;
    console.log(`  repo       ${branch} @ ${sha} (${dirty ? 'uncommitted changes' : 'clean'})`);
  }

  const plan = readPlan();
  const complete = (sprints: readonly Sprint[]): number => sprints.filter(sprint => sprint.state === 'complete').length;
  const done = plan.milestones.filter(milestone => complete(milestone.sprints) === milestone.sprints.length);
  console.log(
    `  recorded   ${complete(plan.sprints)} of ${plan.sprints.length} sprints complete · ` +
      `milestones complete: ${done.map(milestone => milestone.id).join(', ') || 'none'}`,
  );
  for (const sprint of plan.sprints.filter(candidate => candidate.state === 'in progress')) {
    console.log(`             now    ${sprint.id} — ${sprint.name} (milestone ${sprint.milestone})`);
  }
  for (const sprint of readySprints(plan)) {
    console.log(`             ready  ${sprint.id} — ${sprint.name} (milestone ${sprint.milestone})`);
  }
  for (const problem of plan.problems) console.log(`  PROBLEM    ${problem}`);

  const ready = selfTest();
  const runtime = `bun ${Bun.version} ${process.arch}`;
  console.log(
    ready.ok
      ? `  self-test  ok — golden hash ${SELFTEST_HASH} on ${runtime}`
      : `  self-test  FAILED on ${runtime}: ${ready.reason} — the service will refuse every job`,
  );
}

// ---------------------------------------------------------------------------------------------
// The two dev servers
// ---------------------------------------------------------------------------------------------

type Child = {
  name: string;
  kill: (signal?: number | NodeJS.Signals) => void;
  exited: Promise<number>;
};

/** Copies a child's output to this terminal, one prefixed line at a time. */
async function prefixLines(
  stream: ReadableStream<Uint8Array>,
  name: string,
  onLine?: (line: string) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  const emit = (line: string): void => {
    console.log(`[${name}] ${line}`);
    onLine?.(line);
  };
  let buffer = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value !== undefined) buffer += decoder.decode(value, {stream: true});
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
      emit(buffer.slice(0, newline).replace(/\r$/, ''));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  if (buffer.length > 0) emit(buffer);
}

function startChild(name: string, cmd: string[], cwd: string, env: Record<string, string> = {}): Child {
  const proc = Bun.spawn({cmd, cwd, env: {...process.env, ...env}, stdout: 'pipe', stderr: 'pipe'});
  if (proc.stdout !== undefined) void prefixLines(proc.stdout, name);
  if (proc.stderr !== undefined) void prefixLines(proc.stderr, name);
  return {name, kill: signal => proc.kill(signal), exited: proc.exited};
}

const children: Child[] = [];
const hostChecks = startHostChecks(REPO_ROOT, line => console.log(`[checks] ${line}`));
let stopping = false;

async function shutdown(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  hostChecks.stop();
  for (const child of children) child.kill();
  const exited = Promise.all(children.map(child => child.exited.then(() => undefined, () => undefined)));
  await Promise.race([exited, Bun.sleep(2000)]);
  for (const child of children) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

/** True when nothing is listening on the port, whatever protocol it would speak. */
function isPortFree(host: string, port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection({host, port});
    const settle = (free: boolean): void => {
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(1000);
    socket.once('connect', () => settle(false));
    socket.once('timeout', () => settle(true));
    socket.once('error', () => settle(true));
  });
}

type Health = {
  status?: string;
  selftest?: {ok?: boolean};
  runtime?: {bun?: string; arch?: string};
  workers?: {size?: number};
};

/** Polls `/health` until the service answers or the deadline passes; `aborted` ends the wait early. */
async function waitForHealth(url: string, timeoutMs: number, aborted: () => boolean): Promise<Health | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (aborted()) return null;
    try {
      const response = await fetch(url);
      if (response.ok) return (await response.json()) as Health;
    } catch {
      // Not listening yet.
    }
    if (Date.now() >= deadline) return null;
    await Bun.sleep(250);
  }
}

/**
 * Finds the viewer. Vite takes the next free port when 5173 is busy, so the port is discovered
 * rather than assumed, and the page is checked for the viewer's own title so that some other
 * server on one of these ports is not mistaken for it.
 */
async function findViewerUrl(timeoutMs: number): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let port = 5173; port <= 5182; port++) {
      const url = `http://localhost:${port}/`;
      try {
        const response = await fetch(url);
        if (response.ok && (await response.text()).includes('Planetary geology viewer')) return url;
      } catch {
        // Nothing is listening on that port.
      }
    }
    await Bun.sleep(250);
  }
  return null;
}

function describeHealth(health: Health): string {
  const parts = [health.status ?? 'unknown'];
  if (health.selftest?.ok !== undefined) parts.push(`self-test ${health.selftest.ok ? 'ok' : 'failed'}`);
  if (health.runtime?.bun !== undefined) parts.push(`bun ${health.runtime.bun} ${health.runtime.arch ?? ''}`.trim());
  if (health.workers?.size !== undefined) parts.push(`${health.workers.size} workers`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------

console.log('planetary geology — dev');
console.log('');
printStatus();
console.log('');

if (!LOOPBACK_HOSTS.has(HOST)) {
  console.log(`note: the service refuses ${HOST}; without sign-in it accepts loopback addresses only`);
}
// The service is started under `bun --watch`, which stays alive after a failed start, so a port
// that is already taken would otherwise leave a half-running stack waiting for a health check
// that never comes. It is cheaper to find out first.
if (!(await isPortFree(HOST, PORT))) {
  console.log(`something is already listening on ${HOST}:${PORT}`);
  console.log('stop it, or start on another port with PGS_PORT=<port> bun run dev');
  process.exit(1);
}

console.log(`starting the service on ${HOST}:${PORT} and the viewer…`);

let serviceExited = false;
const service = startChild('service', [process.execPath, '--watch', join('src', 'service', 'main.ts')], REPO_ROOT, {
  // Dev worlds are on the hand-written slice, unless something else is asked for.
  PGS_PLANET_DATA: process.env['PGS_PLANET_DATA'] ?? join(REPO_ROOT, 'tests', 'fixtures', 'slice'),
});
const viewer = startChild('viewer', [process.execPath, 'run', 'dev'], VIEWER_DIR, {
  PGS_CHECKS_PORT: String(hostChecks.port),
});
children.push(service, viewer);

void service.exited.then(code => {
  serviceExited = true;
  if (stopping) return;
  console.log(`[service] exited with code ${code}`);
  void shutdown(code === 0 ? 1 : code);
});
void viewer.exited.then(code => {
  if (stopping) return;
  console.log(`[viewer] exited with code ${code}`);
  void shutdown(code === 0 ? 1 : code);
});

const [health, viewerUrl] = await Promise.all([
  waitForHealth(HEALTH_URL, READY_TIMEOUT_MS, () => serviceExited),
  findViewerUrl(READY_TIMEOUT_MS),
]);

console.log('');
if (health === null) {
  console.log(`the service did not answer ${HEALTH_URL} — see the [service] lines above`);
  await shutdown(1);
} else {
  console.log('ready');
  console.log(
    `  viewer   ${viewerUrl ?? DEFAULT_VIEWER_URL}   ` +
      '(the generated world, and every sprint tested against it)',
  );
  console.log(`  service  ${HEALTH_URL}   ${describeHealth(health)}`);
  // The three requests worth trying first, which are the ones the protocol has served since
  // sprint 03: a world, one of its products by key, and the stream that carries its revisions.
  console.log(
    `  world    curl -X POST http://${HOST}:${PORT}/worlds -H 'content-type: application/json' ` +
      `-d '{"protocolVersion":"1","seed":"a seed","profile":"dev"}'`,
  );
  console.log(
    `  product  curl -G http://${HOST}:${PORT}/products ` +
      `--data-urlencode 'key=p:<planetId>:patch:0.2.0.0:height+material' -H 'x-world-id: <worldId>'`,
  );
  console.log(`  events   curl -N 'http://${HOST}:${PORT}/events?worldId=<worldId>'`);
  console.log('           the world line answers with the worldId and planetId the other two take');
  console.log('');
  console.log('also: bun run demo · bun run demo:02 · bun run demo:03 · bun run demo:04 · bun run demo:06 · bun run test · bun run numbers:check');
  console.log('Ctrl-C stops everything.');
  hostChecks.run();
}
