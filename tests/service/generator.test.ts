// Refinements: made in the pool, once for everybody, and kept within a bound.
import {afterEach, describe, expect, test} from 'bun:test';
import {BRICK_CHANNELS, brickAt, cellAt, DEV_PARAMETERS, DEV_SEED, NO_EDITS} from '@planet/core';
import type {ProductRef} from '@planet/protocol';
import {CancelledError, Generator, readPlanetData, WorkerPool, WorldStore, type JobRequest, type PlanetRef} from '@planet/service';
import {at} from '../fixtures/slice/digging.ts';
import {applyHere, PLANET_DATA} from './digging.ts';

const pools: WorkerPool[] = [];
afterEach(async () => {
  await Promise.all(pools.splice(0).map(pool => pool.close()));
});

const PLANET: PlanetRef = (() => {
  const {planetId, descriptor} = new WorldStore(applyHere()).createWorld(DEV_SEED, 'dev', 'owner');
  return {planetId, descriptor};
})();

/** A generator, and every job it sends to its workers. */
function generator(workers = 3, refinementBytes?: number): {made: Generator; pool: WorkerPool; jobs: JobRequest[]} {
  const pool = new WorkerPool(workers, 64, [readPlanetData(PLANET_DATA)]);
  pools.push(pool);
  const jobs: JobRequest[] = [];
  const run = pool.run.bind(pool);
  pool.run = (job, options) => {
    jobs.push(job);
    return run(job, options);
  };
  return {made: new Generator(pool, refinementBytes), pool, jobs};
}

const refined = (jobs: readonly JobRequest[]): string[] =>
  jobs.flatMap(job => (job.kind === 'refine' ? [JSON.stringify(job.target, (_key, value: unknown) => (typeof value === 'bigint' ? String(value) : value))] : []));

const patch = (longitude: number, level = 17): ProductRef => ({
  type: 'patch',
  id: cellAt(at(0.86, longitude, 0), level),
  channels: ['height', 'material'],
});
const brick: ProductRef = {type: 'brick', id: brickAt(at(0.86, 45, 218), DEV_PARAMETERS), channels: BRICK_CHANNELS};

describe('refinements', () => {
  test('are jobs of their own, made once however many products need them', async () => {
    const {made, jobs} = generator();
    await Promise.all([patch(45), patch(45.0001), patch(45, 16), brick].map(ref => made.product(PLANET, ref, NO_EDITS)));
    const targets = refined(jobs);
    expect(targets.length).toBeGreaterThan(1);
    expect(new Set(targets).size).toBe(targets.length);
    expect(made.cached.entries).toBe(targets.length);

    // What is there is used: one job, and no more.
    const before = jobs.length;
    await made.product(PLANET, patch(45.0002), NO_EDITS);
    expect(jobs.length).toBe(before + 1);
  });

  test('are not made for whoever has left, and go on for whoever has not', async () => {
    const {made, pool, jobs} = generator(1);
    const [one, two] = [new AbortController(), new AbortController()];
    const products = [
      made.product(PLANET, patch(45), NO_EDITS, {signal: one.signal}),
      made.product(PLANET, patch(45.0001), NO_EDITS, {signal: two.signal}),
    ];
    while (refined(jobs).length === 0) await Bun.sleep(1);
    one.abort();
    await expect(products[0]!).rejects.toBeInstanceOf(CancelledError);
    expect((await products[1]!).contentHash).toMatch(/^[0-9a-f]{64}$/);

    made.clear();
    const three = new AbortController();
    const before = refined(jobs).length;
    const left = made.product(PLANET, patch(45), NO_EDITS, {signal: three.signal});
    while (refined(jobs).length === before) await Bun.sleep(1);
    three.abort();
    await expect(left).rejects.toBeInstanceOf(CancelledError);
    while (pool.busy > 0) await Bun.sleep(1);
    // The domain was being made. The sub-basins that would have followed never were.
    expect(refined(jobs).length).toBe(before + 1);
    expect([pool.busy, pool.queueDepth]).toEqual([0, 0]);
  }, 20_000);

  test('are kept up to a number of bytes, and made again the same', async () => {
    const [all, few] = [generator(), generator(3, 7_000_000)];
    const places = [44.5, 45, 45.5, 44.5].map(longitude => patch(longitude));
    const hashes: string[][] = [[], []];
    for (const ref of places) {
      const values = await Promise.all([all, few].map(({made}) => made.product(PLANET, ref, NO_EDITS)));
      values.forEach((value, index) => hashes[index]!.push(value.contentHash));
      expect(few.made.cached.bytes).toBeLessThanOrEqual(7_000_000);
    }
    expect(hashes[1]).toEqual(hashes[0]!);
    expect(new Set(hashes[0]).size).toBe(3);
    expect(all.made.cached.bytes).toBeGreaterThan(7_000_000);
    expect(refined(few.jobs).length).toBeGreaterThan(refined(all.jobs).length);
  }, 20_000);
});
