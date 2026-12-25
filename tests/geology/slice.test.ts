// The geology of the slice as it stands today: the fault where its crust has carried it, the split
// vein with halves that match, one deposit code for the drained cave and the flooded cavity, and one
// fluid level in both once a shaft joins them.
import {describe, expect, test} from 'bun:test';
import {
  ALL_AGES,
  BRICK_CHANNELS,
  FEATURE_TYPES,
  MATERIAL_NAMES,
  brickIdToString,
  cavityBricks,
  materialCode,
  openPlanet,
  pointDirection,
  queryFeatures,
  readSnapshot,
  requestBrick,
  riverInfluence,
  sampleVolumeBatch,
  scaleVector,
  tangentFrame,
  unitVector,
  waterTable,
  type BrickId,
  type Feature,
  type Vec3,
  type VolumeContext,
} from '@planet/core';
import {alongPath, at, dig, tunnelDigs, tunnelPath, volumeContext, voxelCentres} from '../fixtures/slice/digging.ts';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE} from '../fixtures/slice/index.ts';
import {place} from '../fixtures/slice/places.ts';
import {RADIUS, angleBetween} from '../partition/helpers.ts';

const context = volumeContext();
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

/** The bricks that one of the slice's two cavities opens. */
function bricksOf(name: string): BrickId[] {
  const alone = {...planet, deposits: planet.deposits.filter(({deposit}) => deposit.name === name)};
  return cavityBricks({centre: at(0.8602, 45.0013, 0), radiusMeters: 250, lowMeters: 150, highMeters: 260}, alone);
}

describe('the cave and the flooded cavity', () => {
  test('come from one deposit code: with their histories exchanged they exchange contents, and no rock changes', () => {
    const data = structuredClone(SLICE_DATA.snapshot) as unknown as {deposits: {name: string; storage: string; fill: unknown[]}[]};
    const [cave, cavity] = ['Drained cave', 'Flooded cavity'].map(name => data.deposits.find(deposit => deposit.name === name)!) as [
      (typeof data.deposits)[0],
      (typeof data.deposits)[0],
    ];
    expect(cave.storage).toBe(cavity.storage);
    // Each keeps its own steps; only what came in differs.
    cave.fill = [{step: 118, substance: 'water', levelMeters: null}];
    cavity.fill = [{step: 124, substance: 'water', levelMeters: null}, {step: 124, substance: 'air', levelMeters: null}];
    const swapped: VolumeContext = {
      planet: openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE),
      // Water in a cave moves no ground.
      refinements: context.refinements,
    };
    for (const [name, wetBefore] of [['Drained cave', false], ['Flooded cavity', true]] as const) {
      // Every fourth: they lie in a row through the whole cavity, and those at the ground take long.
      const bricks = bricksOf(name).filter((_, i) => i % 4 === 0);
      expect(bricks.length).toBeGreaterThan(8);
      let [before, after] = [0, 0];
      for (const id of bricks) {
        const [one, other] = [context, swapped].map(using => requestBrick(id, BRICK_CHANNELS, using));
        expect(Bun.deepEquals([one!.density, one!.material], [other!.density, other!.material])).toBe(true);
        for (const code of one!.fluid!) before += code;
        for (const code of other!.fluid!) after += code;
      }
      expect([name, before > 0, after > 0]).toEqual([name, wetBefore, !wetBefore]);
    }
  }, 30_000);
});

describe('the shaft from the drained cave to the flooded cavity', () => {
  const digs = tunnelDigs('Joining shaft');
  const {edits, results} = dig(context, digs);
  const dug: VolumeContext = {...context, edits};
  const joins = results.findIndex(({body}) => body !== null);
  const [cave, cavity] = planet.deposits.slice(1).map(({id}) => id) as [string, string];
  const tableAt = ({x, y, z}: Vec3): number => {
    const scale = RADIUS / Math.hypot(x, y, z);
    return waterTable(planet, riverInfluence(planet.rivers, x * scale, y * scale, z * scale, 0));
  };

  test('holds no fluid until it opens the cavity, and then makes one body with one level', () => {
    expect(joins).toBeGreaterThan(10);
    for (const {body, fluidBricks, fluidLevels} of results.slice(0, joins)) {
      expect([body, fluidBricks, fluidLevels]).toEqual([null, [], []]);
    }
    expect(edits.bodies).toHaveLength(1);
    const [body] = edits.bodies;
    expect(body!.networks).toEqual([cave, cavity]);
    expect(body!.digs).toEqual(digs.map((_, i) => i));
    expect(body!.fluid).toBe('water');
    // The river's level, which is the water table here: 24 m below the cave, 5 m above the cavity.
    expect(body!.volumeM3).toBeNull();
    expect(Math.abs(body!.levelMeters - tableAt(digs[joins]!.centre))).toBeLessThan(0.05);
    expect(results[joins]!.fluidLevels.map(({network}) => network)).toEqual([cave, cavity]);
    for (const [i, result] of results.entries()) if (i > joins) expect(result.replaces).toEqual([`body-${i - 1}`]);
  });

  test('fills with water up to that level, and the cave above it stays dry', () => {
    const {levelMeters} = edits.bodies[0]!;
    const inShaft = alongPath(tunnelPath('Joining shaft'), 0.2);
    const {fluid, cavity: open} = sampleVolumeBatch(inShaft, ['fluid', 'cavity'], dug);
    expect(open!.every(c => c === 1)).toBe(true);
    const wet = inShaft.map(({x, y, z}) => Math.hypot(x, y, z) - RADIUS <= levelMeters);
    expect([...fluid!].map(Boolean)).toEqual(wet);
    expect(new Set(wet).size).toBe(2);
    const hearts = [at(0.8602698, 45.001529, 232), at(0.8602248, 45.0017988, 196.5)];
    expect([...sampleVolumeBatch(hearts, ['fluid'], dug).fluid!]).toEqual([0, 1]);
  });

  test('leaves every open voxel of the cavity, the shaft and the chamber it starts in wet below that level, and dry above it', () => {
    const {levelMeters} = edits.bodies[0]!;
    const bricks = new Map(
      [...bricksOf('Flooded cavity'), ...results.flatMap(({bricks: changed}) => changed)].map(id => [brickIdToString(id), id]),
    );
    const counts = {wet: 0, dry: 0};
    for (const id of bricks.values()) {
      const {density, fluid} = requestBrick(id, BRICK_CHANNELS, dug);
      voxelCentres(id, context).forEach(({x, y, z}, voxel) => {
        if (density![voxel] !== 0) return;
        const above = Math.hypot(x, y, z) - RADIUS - levelMeters;
        const wet = fluid![voxel] !== 0;
        counts[wet ? 'wet' : 'dry']++;
        if (wet !== above <= 0) throw new Error(`voxel ${voxel} of ${brickIdToString(id)}, ${above} m above the level, is ${wet ? 'wet' : 'dry'}`);
      });
    }
    expect(counts.wet).toBeGreaterThan(1_000);
    expect(counts.dry).toBeGreaterThan(1_000);
  }, 30_000);
});
