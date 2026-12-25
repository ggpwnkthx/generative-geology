// Amplitude limits: every stage declares one and is held to it, or nothing is generated.
import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {
  DETAIL_STAGES,
  PROFILE_NAMES,
  STAGE_NAMES,
  clampToStage,
  requestPatch,
  sampleSurfaceBatch,
  stageLimits,
  surfaceContext,
  type StageName,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {line, place, sliceContext} from '../fixtures/slice/places.ts';

describe('declarations', () => {
  test('every stage declares a positive limit in every profile', () => {
    for (const profile of PROFILE_NAMES) {
      const limits = stageLimits(profile);
      for (const name of STAGE_NAMES) expect(limits[name]).toBeGreaterThan(0);
    }
  });

  for (const name of STAGE_NAMES) {
    test(`without the declaration of "${name}" nothing opens`, () => {
      const rest = DETAIL_STAGES.filter(stage => stage.name !== name);
      expect(() => stageLimits('dev', rest)).toThrow(name);
      const unlimited = DETAIL_STAGES.map(stage =>
        stage.name === name ? {...stage, limitMeters: {release: 1, dev: Infinity}} : stage,
      );
      expect(() => stageLimits('dev', unlimited)).toThrow(name);
    });

    test(`the height function refuses to run "${name}" without its limit`, () => {
      const planet = openSlice();
      const limits = {...planet.limits} as Partial<Record<StageName, number>>;
      delete limits[name];
      const broken = surfaceContext({...planet, limits: limits as typeof planet.limits}, sliceStore);
      // The river's gorge runs every stage but open ground, and the sea off the coast runs that.
      const where = name === 'open-ground' ? place(-3, 45) : place(0.86, 45);
      expect(() => sampleSurfaceBatch([where], ['height'], broken)).toThrow(name);
    });
  }

  test('no source adds a stage name that is not declared', () => {
    const source = readFileSync(new URL('../../src/core/terrain/surface/evaluate.ts', import.meta.url), 'utf8');
    const used = [...source.matchAll(/clampToStage\(\s*limits,\s*'([^']+)'/g)].map(match => match[1]!);
    expect([...new Set(used)].sort()).toEqual([...STAGE_NAMES].sort());
  });
});

const shared = sliceContext();
/** Refinements made with the limits in place, for planets that lack one. */
const sliceStore = shared.store;
sampleSurfaceBatch([place(0.86, 45)], ['height'], shared);

describe('clamping', () => {
  test('a stage is held to its limit and left alone within it', () => {
    const limits = stageLimits('dev');
    for (const name of STAGE_NAMES) {
      const limit = limits[name];
      expect(clampToStage(limits, name, limit * 5)).toBe(limit);
      expect(clampToStage(limits, name, -limit * 5)).toBe(-limit);
      expect(clampToStage(limits, name, limit / 3)).toBe(limit / 3);
    }
  });

  test('tightening the limits holds the whole surface to them', () => {
    // With every limit at a tenth of a metre the ground is the global model within their sum; if a
    // stage ignored its limit it would stand out by metres.
    const planet = openSlice();
    const tight = Object.fromEntries(STAGE_NAMES.map(name => [name, 0.1])) as Record<StageName, number>;
    const nearlyNone = Object.fromEntries(STAGE_NAMES.map(name => [name, 1e-9])) as Record<StageName, number>;
    const points = [...line([0.86, 44.97], [0.86, 45.03], 200), ...line([-3, 44], [-3, 46], 50), ...line([-1.9, 45], [-0.9, 45], 50)];
    const source = {...shared.refinements};
    const smooth = sampleSurfaceBatch(points, ['height'], {planet: {...planet, limits: nearlyNone}, refinements: source}).height!;
    const held = sampleSurfaceBatch(points, ['height'], {planet: {...planet, limits: tight}, refinements: source}).height!;
    const free = sampleSurfaceBatch(points, ['height'], {planet, refinements: source}).height!;
    let furthest = 0;
    held.forEach((height, i) => {
      expect(Math.abs(height - smooth[i]!)).toBeLessThanOrEqual(0.3 + 1e-6);
      furthest = Math.max(furthest, Math.abs(free[i]! - smooth[i]!));
    });
    expect(furthest).toBeGreaterThan(30);
  });
});

test('the limits put the cut-offs where the dev profile has them', () => {
  // The rule sprint 07 will derive them by, with one pixel of visible error: a level is drawn from
  // where its quads are 8 pixels wide, so leaving a tier out at level L shows as 8 · limit / quad.
  const {parameters, limits} = openSlice();
  const quad = (level: number): number =>
    (Math.sqrt((4 * Math.PI) / 6) * parameters.planetRadiusMeters) / 2 ** level / parameters.patchQuads;
  const cutOff = (missing: number): number => {
    let level = 0;
    while ((8 * missing) / quad(level) <= 1) level++;
    return level;
  };
  const fine = limits['sub-basin'] + limits.local;
  expect(cutOff(limits.domain + limits.river + fine)).toBe(parameters.domainCutOffLevel);
  expect(cutOff(fine)).toBe(parameters.subBasinCutOffLevel);
});

test('a patch at every tier is generated without a limit missing', () => {
  for (const level of [0, 5]) {
    const patch = requestPatch({face: 0, level, x: 0, y: 0}, ['height'], shared);
    expect(patch.height!.length).toBe(65 * 65);
  }
});
