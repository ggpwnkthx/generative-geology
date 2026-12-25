// What plate motion does to a feature: the split vein and the fault, in the volume of today.
import {describe, expect, test} from 'bun:test';
import {
  ALL_AGES,
  FEATURE_TYPES,
  MATERIAL_NAMES,
  cellAt,
  cellBounds,
  materialCode,
  pointDirection,
  queryFeatures,
  requestFeatures,
  sampleVolumeBatch,
  scaleVector,
  tangentFrame,
  unitVector,
  type Feature,
  type Vec3,
} from '@planet/core';
import {METERS_PER_DEGREE, place, sliceContext} from '../fixtures/slice/places.ts';
import {RADIUS, angleBetween} from '../partition/helpers.ts';

const context = sliceContext();
const {planet} = context;
const ORE = materialCode('ore');
const vein = planet.deposits.find(({deposit}) => deposit.name === 'Split vein')!;
const FORMED = 45;

const column = (latitude: number, longitude: number, radiusMeters = 50): Parameters<typeof queryFeatures>[0] => ({
  centre: scaleVector(place(latitude, longitude), RADIUS),
  radiusMeters,
  lowMeters: -Infinity,
  highMeters: Infinity,
});
const everything = queryFeatures(column(2, 45, 1e6), FEATURE_TYPES, ALL_AGES, planet);
const feature = (type: string): Feature => everything.find(found => found.type === type)!;

const materials = (directions: readonly Vec3[], elevation: number): number[] => [
  ...sampleVolumeBatch(directions.map(d => scaleVector(d, RADIUS + elevation)), ['material'], context).material!,
];

/** The places `metres` to each side of a piece's middle, across it, every quarter metre. */
function across(from: Vec3, to: Vec3, metres: number): Vec3[] {
  const middle = unitVector({x: from.x + to.x, y: from.y + to.y, z: from.z + to.z});
  const {a, b} = tangentFrame(middle);
  const run = {x: to.x - from.x, y: to.y - from.y, z: to.z - from.z};
  const [along, aside] = [run.x * a.x + run.y * a.y + run.z * a.z, run.x * b.x + run.y * b.y + run.z * b.z];
  const length = Math.hypot(along, aside);
  return Array.from({length: metres * 8 + 1}, (_, i) => {
    const s = (i / 4 - metres) / RADIUS / length;
    const [u, v] = [-aside * s, along * s];
    return unitVector({
      x: middle.x + a.x * u + b.x * v,
      y: middle.y + a.y * u + b.y * v,
      z: middle.z + a.z * u + b.z * v,
    });
  });
}

describe('the split vein', () => {
  test('is one feature with one ID and a piece on each side of the rift', () => {
    const veins = everything.filter(({type}) => type === 'vein');
    expect(veins).toHaveLength(1);
    expect(veins[0]!.id).toBe(vein.id);
    expect(veins[0]!.pieces.map(({crust}) => crust)).toEqual([2, 3]);
    // Asked for on either side, it is the same feature, whole.
    for (const [latitude, longitude] of [[2.62, 45.45], [2.72, 46.34]] as const) {
      expect(queryFeatures(column(latitude, longitude, 2000), ['vein'], ALL_AGES, planet)).toEqual(veins);
    }
  });

  test('is ore in the volume at its place of today on both sides, as thick as it formed', () => {
    for (const {crust, points} of feature('vein').pieces) {
      const uplift = planet.frames.upliftSince(crust, FORMED);
      const [from, to] = crust === 2 ? [points[0]!, points[1]!] : [points[points.length - 2]!, points[points.length - 1]!];
      const ore = materials(across(from, to, 20), uplift).map(code => code === ORE);
      // Dipping 75 degrees, 6 m of vein are 6.2 m across the ground, around the trace.
      expect(ore.filter(Boolean).length / 4).toBeCloseTo(6 / Math.sin((75 * Math.PI) / 180), 0);
      const middle = (ore.indexOf(true) + ore.lastIndexOf(true)) / 2;
      expect(Math.abs(middle / 4 - 20)).toBeLessThan(0.5);
      expect(ore.slice(ore.indexOf(true), ore.lastIndexOf(true) + 1)).not.toContain(false);
    }
  });

  test('has halves that match where the rift cut it, and nothing on the floor between them', () => {
    const [west, east] = feature('vein').pieces;
    const [end, start] = [west!.points[west!.points.length - 1]!, east!.points[0]!];
    const back = [end, start].map(point => planet.frames.toCrustFrame(unitVector(point), 1, FORMED)!.direction);
    expect(angleBetween(back[0]!, back[1]!) * RADIUS).toBeLessThan(0.01);
    // Today the rift floor lies between them.
    const apart = angleBetween(end, start) * RADIUS;
    expect(apart).toBeGreaterThan(20_000);
    const between = Array.from({length: 41}, (_, i) => {
      const t = (i + 1) / 42;
      return unitVector({x: end.x + (start.x - end.x) * t, y: end.y + (start.y - end.y) * t, z: end.z + (start.z - end.z) * t});
    });
    expect(materials(between, 100)).not.toContain(ORE);
  });

  test('is found from its crust frame: ore at any place it formed in, carried to today', () => {
    if (vein.deposit.shape.kind !== 'sheet') throw new Error('not a sheet');
    const trace = vein.deposit.shape.trace.map(pointDirection);
    let sides = '';
    for (const t of [0.1, 0.3, 0.45, 0.6, 0.8, 0.9]) {
      const i = Math.floor(t * (trace.length - 1));
      const f = t * (trace.length - 1) - i;
      const [a, b] = [trace[i]!, trace[i + 1]!];
      const formed = unitVector({x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f});
      const today = planet.frames.toPresent(1, FORMED, formed);
      sides += today.crust;
      expect(materials([today.direction], today.upliftMeters)).toEqual([ORE]);
    }
    expect(sides).toMatch(/^2+3+$/);
  });
});

describe('the fault', () => {
  test('is a feature where its crust has carried it, not where it formed', () => {
    const {pieces, step} = feature('fault');
    expect(step).toBe(20);
    const ends = [pieces[0]!.points[0]!, pieces[pieces.length - 1]!.points[pieces[pieces.length - 1]!.points.length - 1]!];
    for (const [i, [latitude, longitude]] of ([[0.15, 43.85], [1.75, 44.65]] as const).entries()) {
      expect(angleBetween(ends[i]!, place(latitude, longitude)) * RADIUS).toBeLessThan(100);
    }
    const formed = planet.snapshot.events.find(({kind}) => kind === 'fault')!;
    if (formed.kind !== 'fault') throw new Error('not a fault');
    expect(angleBetween(pointDirection(formed.trace[0]!), ends[0]!) * RADIUS).toBeGreaterThan(1e6);
  });

  test('has moved the layers beside it by twice its throw, at its present position', () => {
    const {points} = feature('fault').pieces[0]!;
    const sides = across(points[0]!, points[1]!, 500);
    const limestone = MATERIAL_NAMES.indexOf('limestone');
    // The lowest limestone in a column: the base of the layer, 40 m where nothing moved it.
    const base = (direction: Vec3): number => {
      const elevations = Array.from({length: 401}, (_, i) => i * 0.5 - 60);
      const {material} = sampleVolumeBatch(elevations.map(e => scaleVector(direction, RADIUS + e)), ['material'], context);
      return elevations[material!.indexOf(limestone)]!;
    };
    const [one, other] = [base(sides[0]!), base(sides[sides.length - 1]!)];
    expect(Math.abs(one - other)).toBeGreaterThan(110);
    expect(Math.abs(one - other)).toBeLessThanOrEqual(120.5);
    // The step is at the trace: a metre to each side the layers already stand apart.
    const near = [base(sides[sides.length / 2 - 8.5]!), base(sides[sides.length / 2 + 7.5]!)];
    expect(Math.abs(near[0]! - near[1]!)).toBeGreaterThan(110);
  });
});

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
