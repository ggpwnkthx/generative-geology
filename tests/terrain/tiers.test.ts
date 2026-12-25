// Tiers: a patch's level alone fixes them, and the cut-offs come from the profile.
import {describe, expect, test} from 'bun:test';
import {
  DEV_PARAMETERS,
  authoritativeTiers,
  cellAt,
  preparePlanet,
  requestPatch,
  sampleSurfaceBatch,
  sampleSurfaceLod,
  surfaceContext,
  tiersOfLevel,
  type ProfileParameters,
  type SubBasinId,
} from '@planet/core';
import {SLICE_DESCRIPTOR, SLICE_DRAINAGE, SLICE_SNAPSHOT} from '../fixtures/slice/index.ts';
import {line, place, sliceContext} from '../fixtures/slice/places.ts';

const context = sliceContext();

/** A context that records which refinements it is asked for. */
function watched(): {asked: {domains: Set<number>; subBasins: Set<string>}; context: typeof context} {
  const asked = {domains: new Set<number>(), subBasins: new Set<string>()};
  const refinements = {
    domain: (id: number) => (asked.domains.add(id), context.refinements.domain(id)),
    subBasin: (id: SubBasinId) => (asked.subBasins.add(`${id.domain}.${id.subBasin}`), context.refinements.subBasin(id)),
  };
  return {asked, context: {...context, refinements}};
}

describe('the cut-offs', () => {
  test('are read from the parameters', () => {
    for (const [domain, subBasin] of [[6, 8], [5, 7], [7, 7], [9, 12]] as const) {
      const parameters: ProfileParameters = {...DEV_PARAMETERS, domainCutOffLevel: domain, subBasinCutOffLevel: subBasin};
      for (let level = 0; level <= parameters.finestPatchLevel; level++) {
        expect(tiersOfLevel(level, parameters)).toEqual({
          domain: level >= domain,
          subBasin: level >= subBasin,
          quadLevel: level + 6,
        });
      }
    }
  });

  test('decide what a patch asks for', () => {
    const centre = place(0.86, 45.001);
    const expected = [[5, 0, 0], [6, 1, 0], [7, 1, 0], [12, 1, 1]] as const;
    for (const [level, domains, subBasins] of expected) {
      const {asked, context: watching} = watched();
      requestPatch(cellAt(centre, level), ['height'], watching);
      expect(asked.domains.size > 0).toBe(domains > 0);
      expect(asked.subBasins.size > 0).toBe(subBasins > 0);
    }
  });

  test('moving one in the profile moves the tier, at the level and in the surface', () => {
    const parameters: ProfileParameters = {...DEV_PARAMETERS, domainCutOffLevel: 7};
    const moved = preparePlanet({...SLICE_DESCRIPTOR, parameters}, SLICE_SNAPSHOT, SLICE_DRAINAGE);
    const points = line([1, 44.9], [1, 45.1], 30);
    const without = sampleSurfaceLod(points, 6, ['height'], surfaceContext(moved)).height!;
    const withTier = sampleSurfaceLod(points, 6, ['height'], context).height!;
    expect(without).not.toEqual(withTier);
    expect(() => tiersOfLevel(6, {...parameters, subBasinCutOffLevel: 5})).toThrow(RangeError);
  });

  test('are no constants in the code', async () => {
    const source = await Bun.file(new URL('../../src/core/terrain/tiers.ts', import.meta.url)).text();
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(code).toContain('parameters.domainCutOffLevel');
    expect(code).toContain('parameters.subBasinCutOffLevel');
    expect(code).not.toMatch(/\b[68]\b/);
  });
});

test('a level a patch cannot have is refused', () => {
  for (const level of [-1, 0.5, 18, NaN]) expect(() => tiersOfLevel(level, DEV_PARAMETERS)).toThrow(RangeError);
  expect(() => requestPatch({face: 0, level: 18, x: 0, y: 0}, ['height'], context)).toThrow(RangeError);
  expect(() => requestPatch({face: 6, level: 1, x: 0, y: 0}, ['height'], context)).toThrow(RangeError);
  expect(() => requestPatch({face: 0, level: 1, x: 0, y: 0}, ['fluid'], context)).toThrow(RangeError);
});

test('the finest level draws the authoritative surface, bit for bit', () => {
  const points = line([0.86, 44.99], [0.87, 45.01], 100);
  expect(tiersOfLevel(17, DEV_PARAMETERS)).toEqual(authoritativeTiers(DEV_PARAMETERS));
  const finest = sampleSurfaceLod(points, 17, ['height', 'material'], context);
  expect(finest).toEqual(sampleSurfaceBatch(points, ['height', 'material'], context));
});
