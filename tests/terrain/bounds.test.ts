// Height bounds: never violated, known before generation, and the same whatever was generated.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  cellPoint,
  heightBounds,
  sampleSurfaceBatch,
  sampleSurfaceLod,
  surfaceContext,
  type Refinements,
  type SurfaceContext,
  type Vec3,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {place, sliceContext} from '../fixtures/slice/places.ts';
import {randomDirection, randomSequence} from '../partition/helpers.ts';

const context = sliceContext();
const {finestPatchLevel} = context.planet.parameters;

/** Asserts that a cell's bounds hold on every level from its own down, and authoritatively. */
function expectWithin(anchor: Vec3, level: number, random: () => number, count: number, using: SurfaceContext): number {
  const cell = cellAt(anchor, level);
  const {min, max} = heightBounds(cell, using);
  // Corners and edges of the cell among the random points, where a bounding sphere is tightest.
  const points = Array.from({length: count}, (_, i) =>
    i < 4 ? cellPoint(cell, i & 1, i >> 1) : cellPoint(cell, i % 5 === 0 ? 1 : random(), random()),
  );
  const levels = [level, level + 1, level + 2, 8, 10, finestPatchLevel].filter(at => at >= level && at <= finestPatchLevel);
  const heights = [
    sampleSurfaceBatch(points, ['height'], using).height!,
    ...levels.map(at => sampleSurfaceLod(points, at, ['height'], using).height!),
  ];
  for (const list of heights) {
    for (const height of list) {
      if (!(height >= min && height <= max)) {
        throw new Error(`${height} m is outside [${min}, ${max}] of ${JSON.stringify(cell)}`);
      }
    }
  }
  return max - min;
}

describe('on random samples', () => {
  test('in the gorge and the hills around it, at every level', () => {
    const random = randomSequence(41);
    for (let round = 0; round < 3; round++) {
      for (let level = 0; level <= finestPatchLevel; level++) {
        // Within a few kilometres, so that a handful of sub-basins serves all of it.
        const anchor = place(0.86 + 0.06 * (random() - 0.5), 45 + 0.06 * (random() - 0.5));
        // A coarse cell would spread its points over sub-basins that cost a job each.
        if (level >= 9 || round === 0) expectNear(anchor, level, random, 60);
      }
    }
  }, 60_000);

  /** As `expectWithin`, but a cell wider than the hills is sampled only near the anchor. */
  function expectNear(anchor: Vec3, level: number, random: () => number, count: number): void {
    if (level >= 11) return void expectWithin(anchor, level, random, count, context);
    const {min, max} = heightBounds(cellAt(anchor, level), context);
    const points = Array.from({length: count}, () => place(0.86 + 0.05 * (random() - 0.5), 45.03 + 0.05 * (random() - 0.5)));
    const inside = points.filter(point => {
      const [a, b] = [cellAt(point, level), cellAt(anchor, level)];
      return a.face === b.face && a.x === b.x && a.y === b.y;
    });
    for (const at of [level, finestPatchLevel]) {
      for (const height of sampleSurfaceLod(inside, at, ['height'], context).height!) {
        expect(height).toBeGreaterThanOrEqual(min);
        expect(height).toBeLessThanOrEqual(max);
      }
    }
  }

  test('along the shore and over the seaward edge of the coastal domain', () => {
    const random = randomSequence(42);
    for (const latitude of [-0.45, -1.3]) {
      for (const level of [3, 6, 9, 12, 15, 17]) {
        if (level >= 12) expectWithin(place(latitude, 45.02), level, random, 60, context);
        else expectNearLevel(latitude, level, random);
      }
    }
  }, 60_000);

  function expectNearLevel(latitude: number, level: number, random: () => number): void {
    const anchor = place(latitude, 45.02);
    const {min, max} = heightBounds(cellAt(anchor, level), context);
    const points = Array.from({length: 60}, () => place(latitude + 0.02 * (random() - 0.5), 45.02 + 0.02 * (random() - 0.5)));
    const kept = points.filter(point => Bun.deepEquals(cellAt(point, level), cellAt(anchor, level)));
    for (const height of sampleSurfaceBatch(kept, ['height'], context).height!) {
      expect(height).toBeGreaterThanOrEqual(min);
      expect(height).toBeLessThanOrEqual(max);
    }
  }

  test('anywhere on the open sea and the slice’s margins, a whole face included', () => {
    const random = randomSequence(43);
    const none: Refinements = {
      domain: id => context.refinements.domain(id),
      subBasin: () => {
        throw new Error('open ground needs no sub-basin');
      },
    };
    const open = {planet: context.planet, refinements: none};
    for (let i = 0; i < 300; i++) {
      const level = i % (finestPatchLevel + 1);
      // A third of the cells near the slice, west of its domains; the rest anywhere outside it.
      let anchor = i % 3 === 0 ? place(6 * random() - 1, 42 + 0.5 * random()) : randomDirection(random);
      // Coarse cells reach far, so they stay on the southern face, which has no part of the slice.
      if (level < 8) anchor = place(-60 - 20 * random(), 360 * random() - 180);
      if (Math.abs(anchor.z) < 0.2 && anchor.x > 0 && anchor.y > 0 && i % 3 !== 0) continue;
      expectWithin(anchor, level, random, 40, open);
    }
  }, 60_000);
});

describe('before generation', () => {
  test('down to the domain cut-off they need no refinement at all', () => {
    const refuse = (): never => {
      throw new Error('a refinement was asked for');
    };
    const bare = {planet: context.planet, refinements: {domain: refuse, subBasin: refuse}};
    for (let level = 0; level <= 6; level++) {
      const cell = cellAt(place(0.86, 45), level);
      expect(heightBounds(cell, bare)).toEqual(heightBounds(cell, context));
    }
    // One level further they need what the parent is drawn with, and no more.
    const domainOnly = {planet: context.planet, refinements: {...context.refinements, subBasin: refuse}};
    for (const level of [7, 8]) {
      const cell = cellAt(place(0.86, 45), level);
      expect(heightBounds(cell, domainOnly)).toEqual(heightBounds(cell, context));
    }
  });

  test('they are the same with empty caches as after everything around is refined', () => {
    const cell = cellAt(place(0.86, 45.001), 13);
    const cold = heightBounds(cell, surfaceContext(openSlice()));
    sampleSurfaceBatch([place(0.86, 45.001), place(0.83, 44.99), place(0.9, 45.05)], ['height'], context);
    expect(heightBounds(cell, context)).toEqual(cold);
  });
});

test('they tighten with the level until they are useful for culling', () => {
  const at = (level: number): number => {
    const {min, max} = heightBounds(cellAt(place(0.86, 45.001), level), context);
    return max - min;
  };
  expect(at(0)).toBeLessThan(7_000);
  expect(at(9)).toBeLessThan(at(6));
  expect(at(13)).toBeLessThan(at(9));
  expect(at(17)).toBeLessThan(250);
});
