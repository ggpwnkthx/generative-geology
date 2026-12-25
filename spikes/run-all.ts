#!/usr/bin/env bun
// NON-SHIPPING SPIKE CODE (sprint 05). Runs every timing configuration and summarizes it.
//
//   bun spikes/run-all.ts --out out [--only sim|refine] [--quick]
//
// Configurations run one after another, each in a process of its own, so none disturbs another and
// each peak-memory figure belongs to one configuration. The exception is the last refinement
// measurement, which runs eight jobs at once on purpose: that is the per-user cap.
//
// Every sample count gets one full 125-step run and several short ones. The short runs give the
// spread between processes; the full run shows whether the cost of a step drifts.
//
// The machine may be shared. A run waits a while for a quiet moment, and is repeated when other
// processes kept more than `BUSY` cores occupied during it. That rule looks at the load only, never
// at the result, so it cannot favour a fast run; when no attempt was quiet, the one with the least
// outside load is kept and its load is in the summary for the reader to judge.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {hostBusyMs, machine, spread, type Span, type Spread} from './shared/clock.ts';

type SimReport = {
  configuration: {samples: number; steps: number; interval: number};
  load: {otherBusyCores: number; oneMinuteBefore: number};
  total: {wallMs: number; cpuMs: number; processCpuMs: number};
  setup: Record<string, Span>;
  step: {wall: Spread; cpu: Spread; wallMsSum: number; cpuMsByQuarter: (number | null)[]};
  phases: Record<string, Span>;
  oceanCrust: Span[];
  rifts: Span[];
  finish: Record<string, Span>;
  memory: Record<string, number>;
  snapshot: {bytes: number; sections: Record<string, number>; hash: string};
  workload: Record<string, unknown>;
};

type RefineReport = {
  load: {otherBusyCores: number};
  job: {wall: Spread; cpu: Spread; firstJobWallMs: number};
  phases: Record<string, {wall: Spread; cpu: Spread}>;
  iteration: {passMs: number; passesWithin500ms: number};
  randomUnitNs: number;
  workload: Record<string, unknown>;
};

const here = import.meta.dir;
const argument = (name: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const out = resolve(argument('out') ?? 'out');
const only = argument('only');
if (only !== undefined && only !== 'sim' && only !== 'refine') throw new Error(`unknown --only ${only}`);
const quick = process.argv.includes('--quick');

const SIZES = quick ? [3000] : [60_000, 250_000, 500_000];
const FULL_STEPS = quick ? 12 : 125;
const SHORT_STEPS = quick ? 11 : 25;
const SHORT_RUNS = quick ? 2 : 3;
const REFINE_RUNS = quick ? 2 : 4;
const JOBS = quick ? 3 : 30;
const REFINE_GLOBAL = quick ? 3000 : 500_000;
const CONCURRENT = quick ? 2 : 8;
/** The paper's shortest interval between expensive steps, which is the dearest: 20 million years. */
const INTERVAL = 10;

const BUSY = quick ? Infinity : 2.5;
const ATTEMPTS = 3;
const QUIET_WAIT_MS = 45_000;

mkdirSync(join(out, 'raw'), {recursive: true});
const rejected: {name: string; otherBusyCores: number}[] = [];

/** Waits until other processes use fewer than `BUSY` cores for a second, or the wait runs out. */
async function quietMoment(): Promise<void> {
  if (BUSY === Infinity) return;
  const deadline = performance.now() + QUIET_WAIT_MS;
  while (performance.now() < deadline) {
    const busy = hostBusyMs();
    const from = performance.now();
    await Bun.sleep(1000);
    if ((hostBusyMs() - busy) / (performance.now() - from) < BUSY) return;
  }
}

/** Runs one configuration alone, again when the machine was busy with something else. */
async function measure<T extends {load: {otherBusyCores: number}}>(
  name: string,
  script: string,
  args: (string | number)[],
): Promise<T> {
  let best: T | undefined;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await quietMoment();
    const report = await run<T>(`${name}-attempt-${attempt}`, script, args);
    if (best === undefined || report.load.otherBusyCores < best.load.otherBusyCores) {
      if (best !== undefined) rejected.push({name, otherBusyCores: best.load.otherBusyCores});
      best = report;
    } else rejected.push({name, otherBusyCores: report.load.otherBusyCores});
    if (best.load.otherBusyCores <= BUSY) break;
  }
  return best!;
}

async function run<T>(name: string, script: string, args: (string | number)[]): Promise<T> {
  const child = Bun.spawn([process.execPath, join(here, script), ...args.map(String)], {stdout: 'pipe', stderr: 'inherit'});
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error(`${name} failed`);
  writeFileSync(join(out, 'raw', `${name}.json`), text);
  console.error(`${new Date().toISOString()} ${name}`);
  return JSON.parse(text) as T;
}

const medianOf = (spans: Span[]): number => spread(spans.map(span => span.wallMs)).median;
const wallOf = (spans: Record<string, Span>): number => Object.values(spans).reduce((sum, span) => sum + span.wallMs, 0);

const summary: Record<string, unknown> = {quick, machine: machine(), startedAt: new Date().toISOString()};

if (only !== 'refine') {
  const simulations: unknown[] = [];
  for (const samples of SIZES) {
    const full = await measure<SimReport>(`sim-${samples}-full`, 'sim-timing/main.ts', [
      '--samples', samples, '--steps', FULL_STEPS, '--interval', INTERVAL,
    ]);
    const shorts: SimReport[] = [];
    for (let r = 0; r < SHORT_RUNS; r++) {
      shorts.push(await measure<SimReport>(`sim-${samples}-short-${r}`, 'sim-timing/main.ts', [
        '--samples', samples, '--steps', SHORT_STEPS, '--interval', INTERVAL,
      ]));
    }
    // The short runs' forecast of the full run: everything counted separately, then added up.
    const forecast = (report: SimReport): number =>
      wallOf(report.setup) +
      report.step.wall.median * FULL_STEPS +
      medianOf(report.oceanCrust) * full.oceanCrust.length +
      medianOf(report.rifts) * full.rifts.length +
      wallOf(full.finish);
    simulations.push({
      samples,
      full: {
        steps: FULL_STEPS,
        totalWallMs: full.total.wallMs,
        totalCpuMs: full.total.cpuMs,
        totalProcessCpuMs: full.total.processCpuMs,
        stepWall: full.step.wall,
        stepCpu: full.step.cpu,
        stepCpuMsByQuarter: full.step.cpuMsByQuarter,
        phaseWallMsPerStep: Object.fromEntries(
          Object.entries(full.phases).map(([name, span]) => [name, span.wallMs / FULL_STEPS]),
        ),
        oceanCrustWall: spread(full.oceanCrust.map(span => span.wallMs)),
        riftWall: spread(full.rifts.map(span => span.wallMs)),
        setupWallMs: wallOf(full.setup),
        finishWallMs: Object.fromEntries(Object.entries(full.finish).map(([name, span]) => [name, span.wallMs])),
        memory: full.memory,
        snapshot: full.snapshot,
        workload: full.workload,
        otherBusyCores: full.load.otherBusyCores,
      },
      repeats: {
        steps: SHORT_STEPS,
        stepWallMedians: spread(shorts.map(report => report.step.wall.median)),
        stepCpuMedians: spread(shorts.map(report => report.step.cpu.median)),
        wallOverCpu: spread(shorts.map(report => report.total.wallMs / report.total.cpuMs)),
        forecastFullWallMs: spread(shorts.map(forecast)),
        otherBusyCores: spread(shorts.map(report => report.load.otherBusyCores)),
        sameSnapshotHash: new Set(shorts.map(report => report.snapshot.hash)).size === 1,
      },
    });
  }
  // The paper's longest interval: fewer expensive steps, but the crust overlaps for longer.
  const largest = SIZES.at(-1)!;
  const rare = await measure<SimReport>(`sim-${largest}-rare`, 'sim-timing/main.ts', [
    '--samples', largest, '--steps', quick ? 12 : 60, '--interval', quick ? 12 : 60,
  ]);
  summary.simulations = simulations;
  summary.longestInterval = {
    configuration: rare.configuration,
    stepWall: rare.step.wall,
    stepCpuMsByQuarter: rare.step.cpuMsByQuarter,
    oceanCrustWallMs: rare.oceanCrust.map(span => span.wallMs),
    otherBusyCores: rare.load.otherBusyCores,
  };
}

if (only !== 'sim') {
  const refinements: unknown[] = [];
  for (const kind of ['domain', 'sub-basin']) {
    const args = ['--kind', kind, '--jobs', JOBS, '--global', REFINE_GLOBAL];
    const alone: RefineReport[] = [];
    for (let r = 0; r < REFINE_RUNS; r++) alone.push(await measure(`refine-${kind}-${r}`, 'refine-timing/main.ts', args));
    const together = await Promise.all(
      Array.from({length: CONCURRENT}, (_, r) => run<RefineReport>(`refine-${kind}-together-${r}`, 'refine-timing/main.ts', args)),
    );
    const describe = (reports: RefineReport[]): unknown => ({
      processes: reports.length,
      jobsPerProcess: JOBS,
      jobWallMedians: spread(reports.map(report => report.job.wall.median)),
      jobCpuMedians: spread(reports.map(report => report.job.cpu.median)),
      worstJobP95: Math.max(...reports.map(report => report.job.wall.p95)),
      worstJob: Math.max(...reports.map(report => report.job.wall.max)),
      firstJob: spread(reports.map(report => report.job.firstJobWallMs)),
      phaseWallMedians: Object.fromEntries(
        Object.keys(reports[0]!.phases).map(name => [name, spread(reports.map(report => report.phases[name]!.wall.median))]),
      ),
      passMs: spread(reports.map(report => report.iteration.passMs)),
      passesWithin500ms: spread(reports.map(report => report.iteration.passesWithin500ms)),
      randomUnitNs: spread(reports.map(report => report.randomUnitNs)),
      otherBusyCores: spread(reports.map(report => report.load.otherBusyCores)),
      workload: reports[0]!.workload,
    });
    refinements.push({kind, alone: describe(alone), atTheCap: describe(together)});
  }
  summary.refinements = refinements;
}

summary.rejectedAsDisturbed = rejected;
summary.finishedAt = new Date().toISOString();
const name = only === undefined ? 'summary.json' : `summary-${only}.json`;
writeFileSync(join(out, name), `${JSON.stringify(summary, null, 1)}\n`);
console.log(join(out, name));
