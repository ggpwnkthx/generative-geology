// The checks a browser cannot run: typecheck, lint, the numbers check, the build and the tests.
//
// `bun run dev` starts this beside the two servers. It runs a fixed list of commands, never one a
// request names, and serves the results on a loopback port that the viewer's dev server proxies as
// /host-checks. The page puts them next to its own results, against each sprint's acceptance items.
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {HostReport, Result} from '../../src/viewer/checks/board.ts';
import {harnessRows} from '../../tests/cross-runtime/rows.ts';

const GATES: Readonly<Record<string, readonly string[]>> = {
  typecheck: ['run', 'typecheck'],
  lint: ['run', 'lint'],
  numbers: ['run', 'numbers:check'],
  build: ['run', 'build'],
};

/** The slowest files: some start a service per test, some generate much of the slice. Each gets a process of its own. */
const SLOW_TESTS = [
  'tests/service/edits.test.ts',
  'tests/service/edit-jobs.test.ts',
  'tests/service/events.test.ts',
  'tests/terrain/digging.test.ts',
  'tests/determinism/cache-independence.test.ts',
  'tests/service/edit-keys.test.ts',
  'tests/viewer/streaming.test.ts',
];

/** How many processes share the other files. In one they would take most of the time a check may take. */
const SHARED_GROUPS = 4;

const GATE_TIMEOUT_MS = 180_000;

/** As in package.json. Bun's own 5 s is too short for generating the slice while every other check runs. */
const TEST_TIMEOUT = '--timeout=30000';

/** Every test file under a checkout, split into groups that run at the same time. */
export function testGroups(root: string): string[][] {
  const files = readdirSync(join(root, 'tests'), {recursive: true, encoding: 'utf8'})
    .map(file => `tests/${file.replaceAll('\\', '/')}`)
    .filter(file => file.endsWith('.test.ts') && !file.includes('/node_modules/'))
    .sort();
  const slow = SLOW_TESTS.filter(file => files.includes(file));
  const others = files.filter(file => !slow.includes(file));
  // Dealt out in turn, so that the files of one directory, which cost about the same, are spread.
  const shared = Array.from({length: SHARED_GROUPS}, (_, group) => others.filter((_file, at) => at % SHARED_GROUPS === group));
  return [...slow.map(file => [file]), ...shared].filter(group => group.length > 0);
}

/** One result per test file from bun's JUnit report. */
export function readJunit(xml: string): Record<string, Result> {
  const results: Record<string, Result> = {};
  // The files are the outermost suites, indented once; a describe block is nested deeper.
  for (const [, attributes = ''] of xml.matchAll(/^ {2}<testsuite ([^>]*)>/gm)) {
    const read = (name: string): string => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attributes)?.[1] ?? '';
    const tests = Number(read('tests'));
    const failures = Number(read('failures'));
    const skipped = Number(read('skipped'));
    if (read('name') === '') continue;
    results[read('name')] =
      failures > 0
        ? {state: 'fail', detail: `${failures} of ${tests} tests fail`}
        : tests - skipped < 1
          ? {state: 'fail', detail: 'no test ran'}
          : {state: 'pass', detail: `${tests - skipped} tests pass${skipped > 0 ? `, ${skipped} skipped` : ''}`};
  }
  return results;
}

function git(root: string, args: string[]): string {
  const result = spawnSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
  return result.status === 0 ? result.stdout : '';
}

/** A fingerprint of the checkout: its commit, its tracked changes and its untracked files. */
function fingerprint(root: string): string {
  const hash = createHash('sha256').update(git(root, ['rev-parse', 'HEAD'])).update(git(root, ['diff', 'HEAD']));
  for (const file of git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(name => name !== '')) {
    hash.update(file);
    try {
      hash.update(readFileSync(join(root, file)));
    } catch {
      // Removed since it was listed, or not a plain file; its name still counts.
    }
  }
  return hash.digest('hex');
}

function describeCommit(root: string): string {
  const sha = git(root, ['rev-parse', '--short', 'HEAD']).trim();
  if (sha === '') return 'an unknown commit';
  return git(root, ['status', '--porcelain']).trim() === '' ? sha : `${sha} with uncommitted changes`;
}

export type HostChecks = {readonly port: number; run(): void; stop(): void};

export function startHostChecks(root: string, log: (line: string) => void): HostChecks {
  // The checks start their own services; the configuration of the one on screen is not theirs.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PGS_')));
  const rows = harnessRows();
  const active = new Set<{kill(): void}>();
  let gates: Record<string, Result> = {};
  let tests: Record<string, Result> = {};
  let running = false;
  let stopped = false;
  let tested = '';
  let commit = describeCommit(root);

  async function execute(args: readonly string[]): Promise<{code: number; output: string}> {
    const child = Bun.spawn([process.execPath, ...args], {
      cwd: root,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: GATE_TIMEOUT_MS,
    });
    active.add(child);
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    active.delete(child);
    return {code, output: stdout + stderr};
  }

  function failed(name: string, output: string): Result {
    if (!stopped) log(`${name} FAILED\n${output.trim().split('\n').slice(-40).join('\n')}`);
    return {state: 'fail', detail: 'failed; its output is in the terminal'};
  }

  async function gate(name: string, args: readonly string[]): Promise<void> {
    const started = performance.now();
    const {code, output} = await execute(args);
    gates[name] =
      code === 0 ? {state: 'pass', detail: `${((performance.now() - started) / 1000).toFixed(1)} s`} : failed(name, output);
  }

  async function testGroup(files: readonly string[], report: string): Promise<boolean> {
    const {code, output} = await execute(['test', TEST_TIMEOUT, ...files.map(file => `./${file}`), '--reporter=junit', `--reporter-outfile=${report}`]);
    let results: Record<string, Result> = {};
    try {
      results = readJunit(readFileSync(report, 'utf8'));
    } catch {
      // No report: every file in the group is marked below.
    }
    for (const file of files) tests[file] = results[file] ?? {state: 'fail', detail: 'gave no result'};
    if (code !== 0) failed(`tests (${files.length === 1 ? files[0] : `${files.length} files`})`, output);
    return code === 0;
  }

  async function runAll(): Promise<void> {
    const started = performance.now();
    const groups = testGroups(root);
    const reports = mkdtempSync(join(tmpdir(), 'planet-checks-'));
    const now: Result = {state: 'running', detail: ''};
    commit = describeCommit(root);
    tested = fingerprint(root);
    gates = Object.fromEntries([...Object.keys(GATES), 'test'].map(name => [name, now]));
    tests = Object.fromEntries(groups.flat().map(file => [file, now]));
    try {
      const testing = Promise.all(groups.map((files, at) => testGroup(files, join(reports, `${at}.xml`)))).then(passed => {
        const bad = Object.values(tests).filter(result => result.state !== 'pass').length;
        gates['test'] =
          passed.every(Boolean) && bad === 0
            ? {state: 'pass', detail: `${Object.keys(tests).length} files`}
            : {state: 'fail', detail: `${bad} of ${Object.keys(tests).length} files fail`};
      });
      await Promise.all([testing, ...Object.entries(GATES).map(([name, args]) => gate(name, args))]);
    } finally {
      rmSync(reports, {recursive: true, force: true});
    }
    if (stopped) return;
    const summary = Object.entries(gates).map(([name, result]) => `${name} ${result.state === 'pass' ? 'ok' : 'FAILED'}`);
    log(`${summary.join(' · ')} (${((performance.now() - started) / 1000).toFixed(0)} s)`);
  }

  function run(): void {
    if (running || stopped) return;
    running = true;
    runAll()
      .catch((error: unknown) => {
        const detail = `the runner broke: ${(error as Error).message}`;
        log(detail);
        for (const results of [gates, tests]) {
          for (const [name, result] of Object.entries(results)) {
            if (result.state === 'running') results[name] = {state: 'fail', detail};
          }
        }
      })
      .finally(() => {
        running = false;
      });
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname !== '/host-checks') return new Response('not found', {status: 404});
      if (request.method === 'POST') {
        // Another site's page cannot send this header without a permission this server never gives.
        if (request.headers.get('x-planet-checks') !== '1') return new Response('forbidden', {status: 403});
        run();
      } else if (request.method !== 'GET') {
        return new Response('method not allowed', {status: 405});
      }
      const report: HostReport = {
        state: running || tested === '' ? 'running' : 'done',
        stale: tested !== '' && fingerprint(root) !== tested,
        commit,
        runtime: `bun ${Bun.version} ${process.arch}`,
        rows,
        gates,
        tests,
      };
      return Response.json(report, {headers: {'cache-control': 'no-store'}});
    },
  });

  return {
    port: server.port ?? 0,
    run,
    stop() {
      stopped = true;
      for (const child of active) child.kill();
      void server.stop(true);
    },
  };
}
