// The two refinement jobs on the slice: their size, their drainage, and that neighbours agree.
//
// These are the self-consistency checks of the jobs. Whether joins look natural, and the timing of
// the jobs against their budget, are sprint 07's.
import {describe, expect, test} from 'bun:test';
import {
  KERNEL_CELLS,
  WARP_STRETCH,
  domainAt,
  refineDomain,
  refineSubBasin,
  sampleIndex,
  sampleSurfaceBatch,
  subBasinAt,
  type DomainRefinement,
  type LatticeSamples,
  type SubBasinRefinement,
} from '@planet/core';
import {LOWLAND, UPLAND, line, place, sliceContext} from '../fixtures/slice/places.ts';
import {randomDirection, randomSequence} from '../partition/helpers.ts';

const context = sliceContext();
const {planet, refinements} = context;
const {parameters, snapshot} = planet;
const DOMAINS = [refinements.domain(UPLAND), refinements.domain(LOWLAND)];
/** The lowland sub-basin at the gorge, which the cube edge at 45° E runs through. */
const GORGE = subBasinAt(planet, refinements, place(0.86, 45))!;

function countOwn(refinement: DomainRefinement | SubBasinRefinement): number {
  return refinement.own.reduce((sum, own) => sum + own, 0);
}

/** Asserts that every own sample stands above its receiver, and that its water leaves by a root. */
function expectDownhill(refinement: DomainRefinement | SubBasinRefinement): number {
  const {own, bed, receiver} = refinement;
  let roots = 0;
  for (let i = 0; i < own.length; i++) {
    if (own[i] === 0) continue;
    if (receiver[i]! < 0) roots++;
    else if (!(bed[i]! > bed[receiver[i]!]!)) throw new Error(`sample ${i} does not stand above its receiver`);
  }
  return roots;
}

describe('job sizes at the dev profile', () => {
  test('a domain has about 28,000 samples', () => {
    for (const domain of DOMAINS) {
      expect(countOwn(domain) / parameters.domainJobSamples).toBeGreaterThan(0.9);
      expect(countOwn(domain) / parameters.domainJobSamples).toBeLessThan(1.1);
    }
  });

  test('a domain splits into sub-basins of about 52,000 samples on average, none much larger', () => {
    for (const domain of DOMAINS) {
      const perCell = 4 ** (planet.subBasinSampleLevel - planet.domainSampleLevel);
      const average = (countOwn(domain) * perCell) / domain.outlets.length;
      expect(average / parameters.subBasinJobSamples).toBeGreaterThan(0.9);
      expect(average / parameters.subBasinJobSamples).toBeLessThan(1.1);
      const sizes = new Array<number>(domain.outlets.length).fill(0);
      for (const subBasin of domain.subBasin) if (subBasin >= 0) sizes[subBasin]!++;
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(countOwn(domain));
      expect(Math.max(...sizes) * perCell).toBeLessThan(1.2 * parameters.subBasinJobSamples);
      expect(Math.min(...sizes)).toBeGreaterThan(0);
    }
    expect(countOwn(refinements.subBasin(GORGE))).toBeGreaterThan(20_000);
  });
});

describe('drainage', () => {
  test('all water in a domain falls to its one outlet', () => {
    for (const domain of DOMAINS) expect(expectDownhill(domain)).toBe(1);
  });

  test('all water in a sub-basin falls to its one outlet, and upstream water arrives', () => {
    const refined = refinements.subBasin(GORGE);
    expect(expectDownhill(refined)).toBe(1);
    // The main river passes here with the whole upland behind it.
    const most = refined.flow.reduce((a, b) => (b > a ? b : a), 0);
    expect(most / 256).toBeGreaterThan(countOwn(DOMAINS[0]!));
  });

  test('sub-basins are numbered by the position of their outlet, and each drains through it', () => {
    for (const {outlets, subBasin, receiver, own} of DOMAINS) {
      outlets.forEach((outlet, number) => {
        expect(subBasin[outlet]).toBe(number);
        if (number > 0) expect(outlet).toBeGreaterThan(outlets[number - 1]!);
      });
      for (let i = 0; i < own.length; i++) {
        const leaves = own[i] === 1 && receiver[i]! >= 0 && subBasin[receiver[i]!] !== subBasin[i];
        if (leaves) expect(outlets[subBasin[i]!]).toBe(i);
      }
    }
  });

  test('the river falls to the sea on the authoritative surface, through every border it crosses', () => {
    const {points} = planet.courses[0]!;
    const course = points.slice(1).flatMap((to, i) => {
      const from = points[i]!.direction;
      return Array.from({length: 24}, (_, k) => {
        const t = k / 24;
        const {x, y, z} = to.direction;
        return {x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t, z: from.z + (z - from.z) * t};
      });
    });
    const {height} = sampleSurfaceBatch(course, ['height'], context);
    const crossed = new Set<string>();
    for (let i = 0; i < course.length; i += 8) {
      const at = subBasinAt(planet, refinements, course[i]!)!;
      crossed.add(`${at.domain}.${at.subBasin}`);
    }
    for (let i = 1; i < height!.length; i++) {
      if (height![i]! > height![i - 1]!) throw new Error(`the bed rises at ${i}: ${height![i - 1]} to ${height![i]}`);
    }
    expect(crossed.size).toBeGreaterThan(12);
    expect(new Set([...crossed].map(name => name.split('.')[0])).size).toBe(2);
    expect(height![0]!).toBeGreaterThan(800);
    expect(height![height!.length - 1]!).toBeLessThan(snapshot.seaLevelMeters);
  }, 60_000);
});

/** Compares two fields wherever both have a sample; returns how many they share. */
function expectSameWhereShared(
  a: {samples: LatticeSamples; erosion: Float64Array},
  b: {samples: LatticeSamples; erosion: Float64Array},
  wanted: (i: number) => boolean,
): number {
  let shared = 0;
  const {face, x, y, count} = a.samples;
  for (let i = 0; i < count; i++) {
    if (!wanted(i)) continue;
    const other = sampleIndex(b.samples, face[i]!, x[i]!, y[i]!);
    if (other < 0) continue;
    shared++;
    if (!Object.is(a.erosion[i], b.erosion[other])) {
      throw new Error(`sample ${i}: ${a.erosion[i]} on one side, ${b.erosion[other]} on the other`);
    }
  }
  return shared;
}

describe('joins', () => {
  test('erosion is zero on both sides of a domain divide, as far as the other side can see', () => {
    let near = 0;
    for (const domain of DOMAINS) {
      const {samples, erosion} = domain.fields[0]!;
      for (let i = 0; i < samples.count; i++) {
        let atDivide = domain.own[i] === 0;
        for (let dx = -KERNEL_CELLS; dx <= KERNEL_CELLS && !atDivide; dx++) {
          for (let dy = -KERNEL_CELLS; dy <= KERNEL_CELLS && !atDivide; dy++) {
            const j = sampleIndex(samples, samples.face[i]!, samples.x[i]! + dx, samples.y[i]! + dy);
            atDivide = j < 0 || domain.own[j] === 0;
          }
        }
        if (!atDivide) continue;
        near++;
        if (erosion[i] !== 0) throw new Error(`sample ${i} of domain ${domain.domain} erodes at the divide`);
      }
    }
    expect(near).toBeGreaterThan(4_000);
  });

  test('sub-basins that touch hold the same bits wherever their samples overlap, at every level', () => {
    const {samples} = DOMAINS[1]!.fields[0]!;
    const {subBasin} = DOMAINS[1]!;
    const touching = new Set<number>();
    for (let i = 0; i < samples.count; i++) {
      if (subBasin[i] !== GORGE.subBasin) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const j = sampleIndex(samples, samples.face[i]!, samples.x[i]! + dx, samples.y[i]! + dy);
        if (j >= 0 && subBasin[j]! >= 0 && subBasin[j] !== GORGE.subBasin) touching.add(subBasin[j]!);
      }
    }
    expect(touching.size).toBeGreaterThan(3);
    const own = refinements.subBasin(GORGE);
    expect(own.fields.length).toBe(3);
    for (const number of touching) {
      const other = refinements.subBasin({domain: LOWLAND, subBasin: number});
      const shared = own.fields.map((field, level) => expectSameWhereShared(field, other.fields[level]!, () => true));
      for (const count of shared) expect(count).toBeGreaterThan(20);
    }
  });

  test('the divide between the domains is no wall or ditch: no strip along it stands out', () => {
    // Heights across the divide, less the straight line between their ends 12 km away, averaged
    // along 150 km. A ridge or a ditch the join had made would show in the middle of the average.
    const west = 43.95;
    const rows = 100;
    const across = 24;
    const profile = new Array<number>(across + 1).fill(0);
    for (let row = 0; row < rows; row++) {
      const longitude = west + (row / rows) * 1.4;
      // The divide: the last place on this meridian that is still upland.
      let [south, north] = [1.2, 2.6];
      for (let i = 0; i < 24; i++) {
        const middle = (south + north) / 2;
        if (domainAt(planet, place(middle, longitude)) === UPLAND) north = middle;
        else south = middle;
      }
      const half = 12_000 / 111_195;
      const heights = sampleSurfaceBatch(line([south - half, longitude], [south + half, longitude], across), ['height'], {
        planet,
        // Domain detail only: the smaller waves would need every sub-basin on the way.
        refinements: {...refinements, subBasin: id => emptySubBasin(id)},
      }).height!;
      const first = heights[0]!;
      const last = heights[across]!;
      heights.forEach((height, i) => (profile[i]! += (height - first - ((last - first) * i) / across) / rows));
    }
    // Measured: at most 5.4 m anywhere, and 1.2 m between the middle and the quarters. The noise
    // of one row varies by some 30 m over this distance, so a hundred leave about 3 m of it.
    for (const mean of profile) expect(Math.abs(mean)).toBeLessThan(10);
    const middle = profile[across / 2]!;
    const beside = (profile[across / 4]! + profile[(3 * across) / 4]!) / 2;
    expect(Math.abs(middle - beside)).toBeLessThan(4);
  }, 60_000);

  function emptySubBasin(id: {domain: number; subBasin: number}): SubBasinRefinement {
    return {...refinements.subBasin(GORGE), id, fields: [{...DOMAINS[0]!.fields[0]!, erosion: new Float64Array(DOMAINS[0]!.own.length)}]};
  }

  test('the displacement of divides stretches distances by less than it is allowed to', () => {
    // The margin changes by at most twice the displaced distance, so its slope measures it.
    const random = randomSequence(31);
    let steepest = 0;
    for (let i = 0; i < 20_000; i++) {
      const base = place(6 - 8 * random(), 43 + 4 * random());
      const step = randomDirection(random);
      const [x, y, z] = [base.x * planet.radius, base.y * planet.radius, base.z * planet.radius];
      const here = planet.divides.at(x, y, z);
      const there = planet.divides.at(x + 100 * step.x, y + 100 * step.y, z + 100 * step.z);
      if (here.domain !== there.domain) continue;
      steepest = Math.max(steepest, Math.abs(here.margin - there.margin) / 200, Math.abs(here.inland - there.inland) / 200);
    }
    expect(steepest).toBeGreaterThan(0.8);
    expect(steepest).toBeLessThan(WARP_STRETCH);
  });
});

describe('purity', () => {
  test('a job gives the same bits again, from another opened planet, and as copied plain data', () => {
    const other = sliceContext().planet;
    const domain = refineDomain(other, LOWLAND);
    expect(Bun.deepEquals(domain, DOMAINS[1], true)).toBe(true);
    const copied = structuredClone(domain);
    const refined = refineSubBasin(other, GORGE, copied);
    expect(Bun.deepEquals(refined, refinements.subBasin(GORGE), true)).toBe(true);
  });

  test('an ID that does not exist is refused', () => {
    expect(() => refineDomain(planet, 3)).toThrow(RangeError);
    expect(() => refineSubBasin(planet, {domain: LOWLAND, subBasin: 9999}, DOMAINS[1]!)).toThrow(RangeError);
    expect(() => refineSubBasin(planet, {domain: UPLAND, subBasin: 0}, DOMAINS[1]!)).toThrow(RangeError);
  });
});
