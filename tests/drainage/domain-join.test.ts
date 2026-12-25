// The two domains and their sub-basins join: the same in whatever order they are refined, and
// without a ridge or a ditch along the join that the refinement put there.
//
// What counts as a ridge is `ridge` in borders.ts: how far the join stands above the ground beside
// it, on average over its length, in what the joined jobs add to the ground. The ground itself does
// stand higher at the border of two sub-basins, by 5 to 10 m over some kilometres, and it did
// before any job ran: that is the water divide the border follows.
import {describe, expect, test} from 'bun:test';
import {
  KERNEL_CELLS,
  domainAt,
  hashProduct,
  requestPatch,
  cellAt,
  sampleIndex,
  subBasinAt,
  subBasinIdToString,
  surfaceContext,
  type DomainRefinement,
  type SubBasinId,
  type SubBasinRefinement,
  type SurfaceContext,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {LOWLAND, UPLAND, place, sliceContext} from '../fixtures/slice/places.ts';
import {randomSequence, shuffled} from '../partition/helpers.ts';
import {crossingsSouthward, groundOf, joinsAround, ridge, spread, withWall, withoutErosion, type Heights} from './borders.ts';

const context = sliceContext();
const {planet, refinements} = context;
const DOMAINS = [refinements.domain(UPLAND), refinements.domain(LOWLAND)];
const {spacing} = DOMAINS[0]!.fields[0]!.samples;

/** From the narrowest wall a sub-basin's samples can make to three cells of its domain, in metres. */
const DISTANCES = [1 / 16, 1 / 4, 1 / 2, 1, 2, 3].map(cells => cells * spacing);

/** The most a join may stand out, in metres. Measured: 1.2 m between sub-basins, 0 between domains. */
const LIMIT = 2;

/** The highest a line stands out at any distance, up or down. */
const most = (heights: readonly number[]): number => Math.max(...heights.map(Math.abs));

/** What one context's ground has over another's. */
function added(using: SurfaceContext, over: SurfaceContext): Heights {
  const [ground, before] = [groundOf(using), groundOf(over)];
  return points => {
    const bare = before(points);
    return Array.from(ground(points), (height, i) => height - bare[i]!);
  };
}

describe('in any order', () => {
  /** Sub-basins on both sides of the divide where the river crosses it, and of the cube edge at the gorge. */
  const ids = [...new Map(
    [[1.72, 45], [1.95, 45], [1.95, 44.7], [0.86, 45], [0.8, 44.9]].map(([latitude, longitude]) => {
      const id = subBasinAt(planet, refinements, place(latitude!, longitude!))!;
      return [subBasinIdToString(id), id] as const;
    }),
  ).values()];
  const patches = [cellAt(place(1.8, 45), 13), cellAt(place(0.86, 45), 13)];
  const refined = (using: SurfaceContext, id: SubBasinId | number): DomainRefinement | SubBasinRefinement =>
    typeof id === 'number' ? using.refinements.domain(id) : using.refinements.subBasin(id);

  test('both domains and the sub-basins of either refine to the same bits, and to the same ground', () => {
    expect(new Set(ids.map(({domain}) => domain))).toEqual(new Set([UPLAND, LOWLAND]));
    expect(ids.length).toBeGreaterThan(3);
    const random = randomSequence(61);
    const jobs = [UPLAND, LOWLAND, ...ids];
    const expected = patches.map(id => hashProduct(requestPatch(id, ['height', 'material'], context)));
    // The sub-basins before their domains, and then as a shuffle has it.
    for (const order of [[...jobs].reverse(), shuffled(jobs, random)]) {
      const fresh = surfaceContext(openSlice(), new Map());
      for (const id of order) expect(Bun.deepEquals(refined(fresh, id), refined(context, id), true)).toBe(true);
      for (const [i, id] of patches.entries()) expect(hashProduct(requestPatch(id, ['height', 'material'], fresh))).toBe(expected[i]!);
    }
  }, 60_000);
});

describe('on the join', () => {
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

  // This is also what rules out a wall or a step that only one side makes: the halo one keeps of the
  // other would not hold it.
  test('sub-basins that touch hold the same bits wherever their samples overlap, at every level', () => {
    const {names} = joinsAround(context, [place(0.86, 45)], 1);
    const jobs = [...names].map(name => {
      const [domain, subBasin] = name.split('.').map(Number) as [number, number];
      return refinements.subBasin({domain, subBasin});
    });
    expect(jobs.length).toBeGreaterThan(4);
    let compared = 0;
    jobs.forEach((one, a) => {
      for (const other of jobs.slice(a + 1)) {
        one.fields.forEach(({samples, erosion}, level) => {
          const there = other.fields[level]!;
          for (let i = 0; i < samples.count; i++) {
            const j = sampleIndex(there.samples, samples.face[i]!, samples.x[i]!, samples.y[i]!);
            if (j < 0) continue;
            compared++;
            if (!Object.is(erosion[i], there.erosion[j])) {
              throw new Error(`${subBasinIdToString(one.id)} has ${erosion[i]}, ${subBasinIdToString(other.id)} has ${there.erosion[j]}`);
            }
          }
        });
      }
    });
    expect(compared).toBeGreaterThan(2_000);
  });
});

describe('no ridge', () => {
  test('between the two domains, and a wall of 5 m there would be found', () => {
    // The whole divide, but for the river's own way through it.
    const longitudes = spread(43.6, 46.4, 200).filter(longitude => Math.abs(longitude - 45) > 0.05);
    const divide = crossingsSouthward(longitudes, 2.8, 1, points => points.map(point => domainAt(planet, point) === UPLAND));
    // Domain detail only: the sub-basins along 300 km would take a minute, and have a test of their own.
    const {fields, own} = DOMAINS[0]!;
    const flat = [{...fields[0]!, erosion: new Float64Array(own.length)}];
    const some = refinements.subBasin(subBasinAt(planet, refinements, place(0.86, 45))!);
    const domainsOnly = {...refinements, subBasin: (id: SubBasinId) => ({...some, id, fields: flat})};
    const using: SurfaceContext = {planet, refinements: domainsOnly};
    const before: SurfaceContext = {planet, refinements: withoutErosion(domainsOnly, 'domain')};

    expect(most(ridge(divide, DISTANCES, added(using, before)))).toBeLessThan(LIMIT);
    // Nor does the ground as a whole stand out: this divide follows none of its own.
    expect(most(ridge(divide, DISTANCES, groundOf(using)))).toBeLessThan(2 * LIMIT);
    for (const meters of [5, -5]) {
      const walled: SurfaceContext = {planet, refinements: withWall(domainsOnly, 'domain', meters, 1)};
      expect(most(ridge(divide, DISTANCES, added(walled, before)))).toBeGreaterThan(2 * LIMIT);
    }
  }, 60_000);

  test('between sub-basins, across the cube edge and the domains too, and a wall of 5 m there would be found', () => {
    const {between, names} = joinsAround(context, [place(0.86, 45), place(1.72, 45)], 3);
    const borders = [...between.values()].flat();
    expect(new Set([...names].map(name => name.split('.')[0]))).toEqual(new Set([`${UPLAND}`, `${LOWLAND}`]));
    expect(between.size).toBeGreaterThan(10);
    expect(borders.length).toBeGreaterThan(200);
    const before: SurfaceContext = {planet, refinements: withoutErosion(refinements, 'subBasin')};

    expect(most(ridge(borders, DISTANCES, added(context, before)))).toBeLessThan(LIMIT);
    for (const meters of [5, -5]) {
      const walled: SurfaceContext = {planet, refinements: withWall(refinements, 'subBasin', meters, 1)};
      expect(most(ridge(borders, DISTANCES, added(walled, before)))).toBeGreaterThan(2 * LIMIT);
    }
  }, 60_000);
});
