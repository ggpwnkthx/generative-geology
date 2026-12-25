// The cut-off levels follow from the declared amplitude limits and the visible-error budget. This
// fails when a limit, a parameter of the patches or the table in docs/numbers.md moves without the others.
//
// The rule is worked out here a second time, from the numbers alone: the core's function agreeing with
// itself would show nothing.
import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  DETAIL_STAGES,
  DEV_PARAMETERS,
  QUAD_PIXELS,
  STAGE_NAMES,
  VISIBLE_ERROR_PIXELS,
  deriveTierCutOffs,
  omittedMeters,
  sampleSurfaceBatch,
  surfaceContext,
  tiersOfLevel,
  visibleErrorPixels,
  type DetailStage,
  type ProfileParameters,
  type StageName,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {line, sliceContext} from '../fixtures/slice/places.ts';

const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = DEV_PARAMETERS;

/** The stages with every `dev` limit multiplied. */
const scaled = (factor: number): DetailStage[] =>
  DETAIL_STAGES.map(stage => ({...stage, limitMeters: {...stage.limitMeters, dev: stage.limitMeters.dev * factor}}));

describe('the dev cut-offs', () => {
  test('are the derived ones', () => {
    expect(deriveTierCutOffs(DEV_PARAMETERS)).toEqual({domainCutOffLevel, subBasinCutOffLevel});
  });

  test('follow from the limits by hand', () => {
    const limit = (name: StageName): number => DETAIL_STAGES.find(stage => stage.name === name)!.limitMeters.dev;
    const quadMeters = (level: number): number => {
      const faceSide = Math.sqrt((4 * Math.PI * DEV_PARAMETERS.planetRadiusMeters ** 2) / 6);
      return faceSide / 2 ** level / DEV_PARAMETERS.patchQuads;
    };
    const fine = limit('sub-basin') + limit('local');
    const cases = [[domainCutOffLevel, limit('domain') + limit('river') + fine], [subBasinCutOffLevel, fine]] as const;
    for (const [level, meters] of cases) {
      // One pixel, with quads 8 pixels wide: within it on the level before, past it on the cut-off's.
      expect((8 * meters) / quadMeters(level - 1)).toBeLessThanOrEqual(1);
      expect((8 * meters) / quadMeters(level)).toBeGreaterThan(1);
    }
    expect([QUAD_PIXELS, VISIBLE_ERROR_PIXELS]).toEqual([8, 1]);
  });

  test('are the ones docs/numbers.md states, in both of its tables', () => {
    const text = readFileSync(resolve(import.meta.dir, '../../docs/numbers.md'), 'utf8');
    const rows = text.split('\n').filter(row => row.startsWith('| Tier cut-offs |')).map(row => row.split('|').map(cell => cell.trim()));
    expect(rows).toHaveLength(2);
    const [numbers, profiles] = rows;
    expect(numbers![5]).toStartWith(`\`dev\`: domain from level ${domainCutOffLevel}, sub-basin from level ${subBasinCutOffLevel}`);
    expect(profiles![4]).toStartWith(`level ${domainCutOffLevel} / level ${subBasinCutOffLevel}`);
  });

  test('leave the tiers to the level alone', () => {
    for (let level = 0; level <= finestPatchLevel; level++) {
      const {domain, subBasin} = tiersOfLevel(level, {...DEV_PARAMETERS, ...deriveTierCutOffs(DEV_PARAMETERS)});
      const left = domain ? (subBasin ? 0 : omittedMeters('sub-basin', DEV_PARAMETERS)) : omittedMeters('domain', DEV_PARAMETERS);
      expect(visibleErrorPixels(left, level, DEV_PARAMETERS)).toBeLessThanOrEqual(VISIBLE_ERROR_PIXELS);
    }
  });
});

describe('the rule', () => {
  test('moves a cut-off by one level for every doubling of the limits, and stays on the planet', () => {
    for (const [factor, by] of [[2, -1], [1 / 2, 1], [1 / 4, 2]] as const) {
      expect(deriveTierCutOffs(DEV_PARAMETERS, scaled(factor))).toEqual({
        domainCutOffLevel: domainCutOffLevel + by,
        subBasinCutOffLevel: subBasinCutOffLevel + by,
      });
    }
    expect(deriveTierCutOffs(DEV_PARAMETERS, scaled(1e9))).toEqual({domainCutOffLevel: 0, subBasinCutOffLevel: 0});
    // The finest level draws the authoritative surface, so it has every tier however little one adds.
    expect(deriveTierCutOffs(DEV_PARAMETERS, scaled(1e-9))).toEqual({
      domainCutOffLevel: finestPatchLevel,
      subBasinCutOffLevel: finestPatchLevel,
    });
  });

  test('reads the patches and the planet, and not the cut-offs that are there', () => {
    const derive = (change: Partial<ProfileParameters>) => deriveTierCutOffs({...DEV_PARAMETERS, ...change});
    const here = {domainCutOffLevel, subBasinCutOffLevel};
    expect(derive({domainCutOffLevel: 1, subBasinCutOffLevel: 2})).toEqual(here);
    // Twice the quads in a patch, or half the planet: a level is as fine as the next one was.
    const finer = {domainCutOffLevel: domainCutOffLevel - 1, subBasinCutOffLevel: subBasinCutOffLevel - 1};
    expect(derive({patchQuads: DEV_PARAMETERS.patchQuads * 2})).toEqual(finer);
    expect(derive({planetRadiusMeters: DEV_PARAMETERS.planetRadiusMeters / 2})).toEqual(finer);
  });

  test('has no level for a stage without a limit', () => {
    for (const name of STAGE_NAMES) {
      expect(() => deriveTierCutOffs(DEV_PARAMETERS, DETAIL_STAGES.filter(stage => stage.name !== name))).toThrow(name);
    }
  });

  test('counts at least what leaving the tiers out does to the ground', () => {
    const planet = openSlice();
    const {store} = sliceContext();
    // The gorge, where the river stage is at work, both sides of the domains' divide, and the shore.
    const points = [...line([0.86, 44.9], [0.86, 45.1], 300), ...line([2.6, 44.6], [1.2, 44.6], 200), ...line([-0.2, 44.8], [-0.9, 44.8], 100)];
    const heights = (without: readonly StageName[]): Float64Array => {
      const limits = {...planet.limits};
      for (const name of without) limits[name] = 1e-9;
      return sampleSurfaceBatch(points, ['height'], surfaceContext({...planet, limits}, store)).height!;
    };
    const full = heights([]);
    const furthest = (without: readonly StageName[]): number =>
      heights(without).reduce((most, height, i) => Math.max(most, Math.abs(height - full[i]!)), 0);
    const [fine, all] = [furthest(['sub-basin', 'local']), furthest(['domain', 'river', 'sub-basin', 'local'])];
    expect(fine).toBeGreaterThan(20);
    expect(fine).toBeLessThanOrEqual(omittedMeters('sub-basin', DEV_PARAMETERS));
    expect(all).toBeGreaterThan(60);
    expect(all).toBeLessThanOrEqual(omittedMeters('domain', DEV_PARAMETERS));
  });
});
