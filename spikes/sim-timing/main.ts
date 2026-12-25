#!/usr/bin/env bun
// NON-SHIPPING SPIKE CODE (sprint 05). Times one global simulation and prints JSON.
//
//   bun spikes/sim-timing/main.ts --samples 500000 --steps 125 --interval 10
//
// `--interval` is the number of steps between ocean-crust generations, and between riftings. The
// tectonics paper runs both every 20 to 120 million years: 10 to 60 steps.
import {
  PhaseClock, hostBusyMs, loadAverage, machine, peakResidentBytes, processCpuMs, spread, threadCpuMs, type Span,
} from '../shared/clock.ts';
import {discardTemporary, divideDomains, encodeSnapshot, hashSnapshot, traceRiverLevels} from './finish.ts';
import {Simulation, type StepStats} from './simulation.ts';

function option(name: string, fallback: number): number {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} needs a positive integer`);
  return value;
}

const samples = option('samples', 60_000);
const steps = option('steps', 125);
const interval = option('interval', 10);

const load = loadAverage();
const busyBefore = hostBusyMs();
const cpuBefore = processCpuMs();
const wallStart = performance.now();
const threadStart = threadCpuMs();
const clock = new PhaseClock();
const sum = (spans: Record<string, Span>): Span => {
  const total = {wallMs: 0, cpuMs: 0};
  for (const span of Object.values(spans)) {
    total.wallMs += span.wallMs;
    total.cpuMs += span.cpuMs;
  }
  return total;
};

const sim = new Simulation(samples, steps);
clock.mark('setup');
const setup = clock.take();

const perStep: Span[] = [];
const phases: Record<string, Span> = {};
const collect = (into: Record<string, Span>, spans: Record<string, Span>): void => {
  for (const [name, span] of Object.entries(spans)) {
    const total = (into[name] ??= {wallMs: 0, cpuMs: 0});
    total.wallMs += span.wallMs;
    total.cpuMs += span.cpuMs;
  }
};
const oceanCrust: (Span & {step: number; gap: number})[] = [];
const rifts: (Span & {step: number})[] = [];
const rarePhases: Record<string, Span> = {};
const stats: StepStats[] = [];

for (let step = 1; step <= steps; step++) {
  clock.start();
  stats.push(sim.advance(name => clock.mark(name)));
  const spans = clock.take();
  perStep.push(sum(spans));
  collect(phases, spans);
  // Rifting falls midway between two ocean-crust steps; the last step always ends on the sphere.
  if (step % interval === interval >> 1) {
    clock.start();
    sim.rift(name => clock.mark(name));
    const taken = clock.take();
    rifts.push({step, ...sum(taken)});
    collect(rarePhases, taken);
  }
  if (step % interval === 0 || step === steps) {
    clock.start();
    const {gap} = sim.generateOceanCrust(name => clock.mark(name));
    const taken = clock.take();
    oceanCrust.push({step, gap, ...sum(taken)});
    collect(rarePhases, taken);
  }
}

clock.start();
sim.finalDrainage();
clock.mark('final drainage');
const domains = divideDomains(sim);
clock.mark('domains');
const rivers = traceRiverLevels(sim, domains);
clock.mark('river-level histories');
const temporaryBytes = sim.temporaryBytes();
const beforeSnapshot = peakResidentBytes();
discardTemporary(sim);
const snapshot = encodeSnapshot(sim, domains, rivers);
clock.mark('snapshot encoding');
const hash = hashSnapshot(snapshot);
clock.mark('snapshot hash');
const finish = clock.take();

const wallMs = performance.now() - wallStart;
const cpuMs = threadCpuMs() - threadStart;
const processCpu = processCpuMs() - cpuBefore;
const tenth = Math.max(1, Math.floor(steps / 10));
const mean = (spans: Span[]): number => spans.reduce((a, s) => a + s.cpuMs, 0) / spans.length;

console.log(JSON.stringify({
  spike: 'sim-timing',
  configuration: {samples, steps, interval},
  machine: machine(),
  load: {
    oneMinuteBefore: load,
    oneMinuteAfter: loadAverage(),
    // Cores kept busy by everything except this process while it ran.
    otherBusyCores: (hostBusyMs() - busyBefore - processCpu) / wallMs,
  },
  total: {wallMs, cpuMs, processCpuMs: processCpu},
  setup,
  step: {
    wall: spread(perStep.map(s => s.wallMs)),
    cpu: spread(perStep.map(s => s.cpuMs)),
    wallMsSum: perStep.reduce((a, s) => a + s.wallMs, 0),
    cpuMsByQuarter: [0, 1, 2, 3].map(q => {
      const quarter = perStep.slice(Math.floor((q * steps) / 4), Math.floor(((q + 1) * steps) / 4));
      return quarter.length > 0 ? mean(quarter) : null;
    }),
    cpuMsFirstTenth: mean(perStep.slice(0, tenth)),
    cpuMsLastTenth: mean(perStep.slice(-tenth)),
  },
  phases,
  oceanCrust,
  rifts,
  rarePhases,
  finish,
  memory: {
    peakResidentBytes: peakResidentBytes(),
    peakBeforeSnapshotBytes: beforeSnapshot,
    workingArrayBytes: sim.workingBytes(),
    temporaryStepBytes: temporaryBytes,
  },
  snapshot: {bytes: snapshot.bytes.length, sections: snapshot.sections, hash},
  workload: {
    first: stats[0],
    middle: stats[steps >> 1],
    last: stats.at(-1),
    domains: domains.outlets.length,
    samplesPerDomain: sim.land / domains.outlets.length,
    catchmentsBeforeGrouping: domains.catchments,
    eventPoints: sim.eventPointCount,
    boundarySamples: sim.boundarySamples,
    erodedOverSettled: sim.eroded / (sim.deposited + sim.exported),
  },
}, null, 1));
