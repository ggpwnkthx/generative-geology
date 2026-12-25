// Asking for features: by place, type, age and depth, and by the cell of a product.
import {describe, expect, test} from 'bun:test';
import {
  ALL_AGES,
  FEATURE_TYPES,
  cellAt,
  cellBounds,
  queryFeatures,
  requestFeatures,
  scaleVector,
} from '@planet/core';
import {openSlice} from '../fixtures/slice/index.ts';
import {METERS_PER_DEGREE, place} from '../fixtures/slice/places.ts';
import {RADIUS, angleBetween} from '../partition/helpers.ts';

const planet = openSlice();

const column = (latitude: number, longitude: number, radiusMeters: number): Parameters<typeof queryFeatures>[0] => ({
  centre: scaleVector(place(latitude, longitude), RADIUS),
  radiusMeters,
  lowMeters: -Infinity,
  highMeters: Infinity,
});
const everything = queryFeatures(column(2, 45, 1e6), FEATURE_TYPES, ALL_AGES, planet);

describe('feature queries', () => {
  test('list features by age, and respect types, ages, places and depths', () => {
    expect(everything.map(({step, type}) => [step, type])).toEqual([[20, 'fault'], [45, 'vein'], [118, 'cavity'], [124, 'cavity']]);
    const near = column(0.8602, 45.0017, 200);
    const cavities = queryFeatures(near, FEATURE_TYPES, ALL_AGES, planet);
    expect(cavities.map(({type}) => type)).toEqual(['cavity', 'cavity']);
    expect(queryFeatures(near, ['vein', 'fault'], ALL_AGES, planet)).toEqual([]);
    expect(queryFeatures(near, FEATURE_TYPES, {firstStep: 119, lastStep: 124}, planet)).toEqual([cavities[1]!]);
    expect(queryFeatures(near, FEATURE_TYPES, {firstStep: 118, lastStep: 118}, planet)).toEqual([cavities[0]!]);
    expect(queryFeatures({...near, highMeters: 210}, FEATURE_TYPES, ALL_AGES, planet)).toEqual([cavities[1]!]);
    expect(queryFeatures(column(-1, 44, 200), FEATURE_TYPES, ALL_AGES, planet)).toEqual([]);
  });

  test('of a cell are a product that holds what lies under the cell', () => {
    const id = cellAt(place(0.8602, 45.0017), 12);
    const product = requestFeatures(id, planet);
    expect(product).toEqual({
      type: 'features',
      id,
      channels: ['features'],
      features: queryFeatures(cellBounds(planet, id), FEATURE_TYPES, ALL_AGES, planet),
    });
    expect(product.features.map(({type}) => type)).toEqual(['cavity', 'cavity']);
    const {points} = product.features[0]!.pieces[0]!;
    expect(angleBetween(points[0]!, place(0.86, 45.0004)) * METERS_PER_DEGREE).toBeLessThan(1);
  });
});
