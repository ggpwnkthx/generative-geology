#!/usr/bin/env bun
// NON-SHIPPING SPIKE CODE (sprint 05). Times the inner loops of refinement jobs and prints JSON.
//
//   bun spikes/refine-timing/main.ts --kind domain --jobs 40 --global 500000
//
// Every job is a different place with different noise. The first job of the process is reported on
// its own: it runs before the engine has compiled the loops, as a new worker's first job does.
import {randomUnit} from '../../src/core/random/index.ts';
import {
  PhaseClock, hostBusyMs, loadAverage, machine, peakResidentBytes, processCpuMs, spread, type Span,
} from '../shared/clock.ts';
import {spikeSeed} from '../shared/noise.ts';
import {GlobalModel, KINDS, RefinementJob} from './job.ts';

function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : (process.argv[at + 1] ?? fallback);
}

const kindName = option('kind', 'domain');
if (kindName !== 'domain' && kindName !== 'sub-basin') throw new Error(`unknown --kind ${kindName}`);
const kind = KINDS[kindName];
const jobs = Number(option('jobs', '40'));
const globalSamples = Number(option('global', '500000'));
/** Extra routing, accumulation and erosion passes per job, to price a real job's iteration. */
const EXTRA_PASSES = 5;
/** The stages the derived constraint names; everything else is reported beside them. */
const REQUIRED = ['place and connect', 'interpolation', 'detail noise', 'routing', 'accumulation'];

const model = new GlobalModel(globalSamples);
const load = loadAverage();
const busyBefore = hostBusyMs();
const cpuBefore = processCpuMs();
const started = performance.now();
const job = new RefinementJob(kind);
const clock = new PhaseClock();
const runs: Record<string, Span>[] = [];
let pieces = 0;

for (let j = 0; j < jobs; j++) {
  const latitude = ((spikeSeed(60, j, 0) >>> 0) / 4294967296 - 0.5) * 2.6;
  const longitude = ((spikeSeed(60, j, 1) >>> 0) / 4294967296 - 0.5) * 2 * Math.PI;
  const seeds = Int32Array.from({length: kind.octaves}, (_, o) => spikeSeed(61, j, o));
  const warp = Int32Array.from({length: 3}, (_, o) => spikeSeed(62, j, o));
  clock.start();
  job.place(spikeSeed(63, j, 0), latitude, longitude);
  job.connect();
  clock.mark('place and connect');
  job.interpolate(model);
  clock.mark('interpolation');
  job.addDetail(seeds, warp);
  clock.mark('detail noise');
  pieces = Math.max(pieces, job.route());
  clock.mark('routing');
  job.accumulate();
  clock.mark('accumulation');
  for (let pass = 0; pass < EXTRA_PASSES; pass++) {
    job.erode();
    job.route();
    job.accumulate();
  }
  clock.mark('extra passes');
  runs.push(clock.take());
}

const elapsed = performance.now() - started;
const otherBusyCores = (hostBusyMs() - busyBefore - (processCpuMs() - cpuBefore)) / elapsed;
const required = (run: Record<string, Span>, field: keyof Span): number =>
  REQUIRED.reduce((sum, name) => sum + run[name]![field], 0);
const warm = runs.slice(1);
const phases = Object.fromEntries(
  Object.keys(runs[0]!).map(name => [
    name,
    {wall: spread(warm.map(run => run[name]!.wallMs)), cpu: spread(warm.map(run => run[name]!.cpuMs))},
  ]),
);
const onePass = phases['extra passes']!.wall.median / EXTRA_PASSES;
const base = spread(warm.map(run => required(run, 'wallMs')));

// What the core's own indexed randomness would cost as lattice noise.
const seed = new Uint8Array(16);
let sink = 0;
const calls = 200_000;
for (let i = 0; i < calls; i++) sink += randomUnit({seed, generatorVersion: 's', featureKind: 1, ownerId: BigInt(i), index: 0});
const randomStart = performance.now();
for (let i = 0; i < calls; i++) sink += randomUnit({seed, generatorVersion: 's', featureKind: 1, ownerId: BigInt(i), index: 1});
const randomUnitNs = ((performance.now() - randomStart) * 1e6) / calls;
if (!(sink > 0)) throw new Error('unreachable');

console.log(JSON.stringify({
  spike: 'refine-timing',
  configuration: {kind: kind.name, samples: kind.samples, octaves: kind.octaves, globalSamples, jobs},
  machine: machine(),
  load: {oneMinuteBefore: load, oneMinuteAfter: loadAverage(), otherBusyCores},
  job: {
    wall: base,
    cpu: spread(warm.map(run => required(run, 'cpuMs'))),
    firstJobWallMs: required(runs[0]!, 'wallMs'),
    microsecondsPerSample: (base.median * 1000) / kind.samples,
  },
  phases,
  firstJob: runs[0],
  iteration: {passMs: onePass, passesWithin500ms: Math.floor((500 - base.p95) / onePass)},
  randomUnitNs,
  workload: {pieces, outletShareOfRain: job.discharge.reduce((a, b) => (a > b ? a : b)) / job.fields[1]!.reduce((a, b) => a + (b > 1 ? b : 1), 0)},
  memory: {peakResidentBytes: peakResidentBytes()},
}, null, 1));
