#!/usr/bin/env bun
// Times the two refinement jobs in one process, whole, the way a worker of the service runs them.
//
//   bun tests/measure/jobs.ts --process 0 --of 6 --sub-basins 12 --domains 3
//
// The first job of each kind is reported on its own: it runs before the engine has compiled the loops,
// as a new worker's first job does. Processes with different numbers take different sub-basins.
import {refineDomain, refineSubBasin, type DomainRefinement} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {LOWLAND, UPLAND} from '../fixtures/slice/places.ts';
import {option, report, timed} from './clock.ts';

const own = Number(option('process', '0'));
const processes = Number(option('of', '1'));
const planet = openSlice();
type Run = {kind: 'domain' | 'sub-basin'; first: boolean; wallMs: number; cpuMs: number; samples: number; withHalo: number};
const runs: Run[] = [];
const sizeOf = ({own: mine}: {own: Uint8Array}): {samples: number; withHalo: number} => ({
  samples: mine.reduce((sum, is) => sum + is, 0),
  withHalo: mine.length,
});

const domains = new Map<number, DomainRefinement>();
for (let round = 0; round < Number(option('domains', '3')); round++) {
  for (const id of own % 2 === 0 ? [UPLAND, LOWLAND] : [LOWLAND, UPLAND]) {
    const {value, wallMs, cpuMs} = timed(() => refineDomain(planet, id));
    domains.set(id, value);
    runs.push({kind: 'domain', first: runs.length === 0, wallMs, cpuMs, ...sizeOf(value)});
  }
}
const all = [...domains.values()].flatMap(domain => [...domain.outlets.keys()].map(subBasin => ({domain, subBasin})));
const count = Number(option('sub-basins', '12'));
for (let i = 0; i < count; i++) {
  // Spread over both domains, and no two processes on the same one.
  const {domain, subBasin} = all[Math.floor(((i * processes + own) * all.length) / (count * processes))]!;
  const {value, wallMs, cpuMs} = timed(() => refineSubBasin(planet, {domain: domain.domain, subBasin}, domain));
  runs.push({kind: 'sub-basin', first: i === 0, wallMs, cpuMs, ...sizeOf(value)});
}
report(runs);
