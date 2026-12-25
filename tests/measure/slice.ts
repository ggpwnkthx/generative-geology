#!/usr/bin/env bun
// Measures the slice for docs/numbers.md, each part in processes of its own, and writes one summary.
//
//   bun tests/measure/slice.ts --out docs/measurements/sprint-07-slice-x64.json    everything, about 2 minutes on a quiet machine
//   bun tests/measure/slice.ts --only shape|cost|frames                             one part
//   bun tests/measure/slice.ts --connect ws://...                                   a Playwright server for the frames
//
// What the slice looks like does not depend on the machine, so those parts run at the same time. What
// is timed runs alone, except the jobs at the per-user cap, which are eight at once on purpose. The host
// may be shared: a timing waits for a quiet moment, how many cores others kept busy is recorded beside it,
// and one that was disturbed is run again once.
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {hostBusyMs, machine, option, spread, type Spread} from './clock.ts';

const ROOT = resolve(import.meta.dir, '../..');
const PROCESSES = 6;
/** BUILD_PLAN.md, "Provisional numbers": refinement jobs at once per user. */
const CAP = 8;
/** Cores that others may keep busy before a timing is taken again. */
const BUSY = 2.5;
/** How long the whole run may wait for that, in all. */
let patienceMs = 90_000;

/** Waits until others keep fewer cores busy for a second, or until the patience is used up. */
async function quietMoment(): Promise<void> {
  while (patienceMs > 0) {
    const [busy, from] = [hostBusyMs(), performance.now()];
    await Bun.sleep(1_000);
    const elapsed = performance.now() - from;
    if ((hostBusyMs() - busy) / elapsed <= BUSY) return;
    patienceMs -= elapsed;
  }
}

type JobRun = {kind: 'domain' | 'sub-basin'; first: boolean; wallMs: number; cpuMs: number; samples: number; withHalo: number};
type ProductRun = {name: string; first: boolean; wallMs: number; cpuMs: number; packMs: number; bytes: number; packedBytes: number};

async function run<T>(script: string, args: readonly (string | number)[] = []): Promise<T> {
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, script), ...args.map(String)], {cwd: ROOT, stdout: 'pipe', stderr: 'pipe'});
  const [text, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const line = text.split('\n').find(found => found.startsWith('@report '));
  if (code !== 0 || line === undefined) throw new Error(`${script} ${args.join(' ')} failed:\n${errors.slice(0, 2_000)}`);
  return JSON.parse(line.slice('@report '.length)) as T;
}

const disturbed: {what: string; otherBusyCores: number}[] = [];

/** Runs one timing in a quiet moment, again when others kept the machine busy. The load decides, never the result. */
async function alone<T>(what: string, start: () => Promise<T>): Promise<{value: T; otherBusyCores: number}> {
  let best: {value: T; otherBusyCores: number} | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await quietMoment();
    const [busy, from, own] = [hostBusyMs(), performance.now(), process.resourceUsage()];
    const value = await start();
    const now = process.resourceUsage();
    const childrenMs = childCpuMs() - lastChildCpuMs;
    lastChildCpuMs += childrenMs;
    const ownMs = (now.userCPUTime + now.systemCPUTime - own.userCPUTime - own.systemCPUTime) / 1_000;
    const otherBusyCores = (hostBusyMs() - busy - childrenMs - ownMs) / (performance.now() - from);
    if (best === null || otherBusyCores < best.otherBusyCores) {
      if (best !== null) disturbed.push({what, otherBusyCores: best.otherBusyCores});
      best = {value, otherBusyCores};
    } else disturbed.push({what, otherBusyCores});
    if (best.otherBusyCores <= BUSY) break;
  }
  return best!;
}

/** Processor time of the children that have ended, in milliseconds: fields 16 and 17 of /proc/self/stat. */
function childCpuMs(): number {
  try {
    const text = Bun.spawnSync(['cat', `/proc/${process.pid}/stat`]).stdout.toString();
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    return (Number(fields[13]) + Number(fields[14])) * 10;
  } catch {
    return NaN;
  }
}
let lastChildCpuMs = childCpuMs();

/** Four significant digits: more than any of this is good for, and small lengths keep theirs. */
function rounded(value: unknown): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number(value.toPrecision(4));
  if (Array.isArray(value)) return value.map(rounded);
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, rounded(part)]));
  return value;
}

function summarizeJobs(processes: readonly JobRun[][]): object {
  const of = (kind: JobRun['kind']): unknown => {
    const runs = processes.flat().filter(job => job.kind === kind);
    const warm = runs.filter(({first}) => !first);
    return {
      wallMs: spread(warm.map(({wallMs}) => wallMs)),
      cpuMs: spread(warm.map(({cpuMs}) => cpuMs)),
      firstInAProcessWallMs: spread(runs.filter(({first}) => first).map(({wallMs}) => wallMs)),
      mediansOfTheProcesses: spread(processes.map(process => spread(process.filter(job => job.kind === kind && !job.first).map(({wallMs}) => wallMs)).median)),
      over500Ms: runs.filter(({wallMs}) => wallMs > 500).length,
      samples: spread(runs.map(({samples}) => samples)),
      microsecondsPerSample: spread(warm.map(({wallMs, samples}) => (wallMs * 1_000) / samples)).median,
      rawWallMs: processes.map(process => process.filter(job => job.kind === kind).map(({wallMs}) => wallMs)),
    };
  };
  return {processes: processes.length, domain: of('domain'), subBasin: of('sub-basin')};
}

function summarizeProducts(runs: readonly ProductRun[]): Record<string, unknown> {
  const names = [...new Set(runs.map(({name}) => name))];
  return Object.fromEntries(
    names.map(name => {
      const own = runs.filter(run => run.name === name);
      const warm = own.filter(({first}) => !first);
      const of = (pick: (run: ProductRun) => number): Spread => spread(warm.map(pick));
      return [name, {
        wallMs: of(({wallMs}) => wallMs),
        cpuMs: of(({cpuMs}) => cpuMs),
        packMs: of(({packMs}) => packMs),
        bytes: of(({bytes}) => bytes).median,
        packedBytes: of(({packedBytes}) => packedBytes),
      }];
    }),
  );
}

const only = option('only', '');
if (!['', 'shape', 'cost', 'frames'].includes(only)) throw new Error(`unknown --only ${only}`);
const summary: Record<string, unknown> = {
  note: 'Output of tests/measure/slice.ts, on the hand-written slice of a dev planet. Rounded to 4 digits. Times are in milliseconds. One shared x64 machine: not the reference hardware.',
  machine: machine(),
  startedAt: new Date().toISOString(),
};

if (only === '' || only === 'shape') {
  const sections = ['sizes', 'stages', 'levels', 'caves'];
  const found = await Promise.all(sections.map(section => run('shape.ts', ['--section', section])));
  summary['shape'] = Object.fromEntries(sections.map((section, i) => [section, found[i]]));
  lastChildCpuMs = childCpuMs();
}

if (only === '' || only === 'cost') {
  const processes: JobRun[][] = [];
  const load: number[] = [];
  for (let process = 0; process < PROCESSES; process++) {
    const {value, otherBusyCores} = await alone(`jobs ${process}`, () => run<JobRun[]>('jobs.ts', ['--process', process, '--of', PROCESSES]));
    processes.push(value);
    load.push(otherBusyCores);
  }
  const together = await alone('jobs at the cap', () =>
    Promise.all(
      Array.from({length: CAP}, (_, process) => run<JobRun[]>('jobs.ts', ['--process', process, '--of', CAP, '--sub-basins', 9, '--domains', 2])),
    ),
  );
  summary['refinement'] = {
    alone: {otherBusyCores: load, ...summarizeJobs(processes)},
    atTheCap: {otherBusyCores: together.otherBusyCores, ...summarizeJobs(together.value)},
  };

  const products: ProductRun[] = [];
  const productLoad: number[] = [];
  let bricks = 0;
  for (let process = 0; process < 2; process++) {
    const {value, otherBusyCores} = await alone(`products ${process}`, () => run<{runs: ProductRun[]; bricks: number}>('products.ts'));
    products.push(...value.runs);
    bricks = value.bricks;
    productLoad.push(otherBusyCores);
  }
  summary['products'] = {processes: 2, bricksOfTheSlice: bricks, otherBusyCores: productLoad, ...summarizeProducts(products)};

  type Served = {workers: number; view: unknown; answers: {products: number; bytes: number; wallMs: number}[]};
  const {value: served, otherBusyCores} = await alone('served', () => run<Served>('served.ts'));
  const of = (pick: (answer: Served['answers'][number]) => number): Spread => spread(served.answers.map(pick));
  summary['service'] = {
    otherBusyCores,
    workers: served.workers,
    view: served.view,
    digAnswers: {products: of(({products: count}) => count), bytes: of(({bytes}) => bytes), wallMs: of(({wallMs}) => wallMs)},
  };
}

if (only === '' || only === 'frames') {
  try {
    const connect = option('connect', '');
    const {value, otherBusyCores} = await alone('frames', () => run<object>('frames.ts', connect === '' ? [] : ['--connect', connect]));
    summary['frames'] = {otherBusyCores, ...value};
  } catch (error) {
    // Not every machine can start a browser. What was measured before stands without it.
    summary['frames'] = null;
    console.error(`no frames were measured: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

summary['repeatedBecauseDisturbed'] = disturbed;
summary['finishedAt'] = new Date().toISOString();
const text = `${JSON.stringify(rounded(summary), null, 1)}\n`;
const out = option('out', '');
if (out === '') console.log(text);
else {
  mkdirSync(dirname(resolve(out)), {recursive: true});
  writeFileSync(out, text);
  console.log(out);
}
