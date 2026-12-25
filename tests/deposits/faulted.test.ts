// Deposits that a younger fault has cut or lifted: where their features lie, where water settles
// when one is dug into, and what is still provisional about a cavity in two halves.
import {describe, expect, test} from 'bun:test';
import {
  ALL_AGES,
  FEATURE_TYPES,
  NO_EDITS,
  applyEdit,
  brickIdToString,
  cavityBricks,
  cellAt,
  contentHash,
  encodeProduct,
  faultOffset,
  length3,
  materialCode,
  openDistance,
  openPlanet,
  queryFeatures,
  readSnapshot,
  requestBrick,
  requestFeatures,
  sampleVolumeBatch,
  scaleVector,
  surfaceContext,
  unitVector,
  type BrickId,
  type DigOperation,
  type Feature,
  type FeaturePiece,
  type PlacedDeposit,
  type Planet,
  type Vec3,
  type VolumeContext,
} from '@planet/core';
import {at, dig, voxelCentres} from '../fixtures/slice/digging.ts';
import {THROUGH_CAVE, THROUGH_CAVITY, THROUGH_VEIN, YOUNG_THROW_METERS, faultedContext} from '../fixtures/slice/faulted.ts';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE, openSlice} from '../fixtures/slice/index.ts';
import {place} from '../fixtures/slice/places.ts';
import {offsetRange} from '../../src/core/terrain/faults.ts';
import {RADIUS, randomSequence} from '../partition/helpers.ts';

/** The river's level beside the caves. */
const TABLE = 206.876;
const slice = openSlice();
/** The young fault runs through the drained cave and has lifted the flooded cavity whole. */
const lifted = faultedContext();
/** It runs through the flooded cavity. */
const parted = faultedContext(THROUGH_CAVITY);

const sphere = (centre: Vec3, radiusMeters: number): DigOperation => ({kind: 'dig', centre, radiusMeters});
const named = ({deposits}: Planet, name: string): PlacedDeposit => deposits.find(({deposit}) => deposit.name === name)!;
const elevationOf = ({x, y, z}: Vec3): number => length3(x, y, z) - RADIUS;
const onGround = (point: Vec3): Vec3 => scaleVector(unitVector(point), RADIUS);
const column = (elevations: readonly [number, number] = [-Infinity, Infinity]): Parameters<typeof queryFeatures>[0] => ({
  centre: at(0.8602, 45.0013, 0),
  radiusMeters: 250,
  lowMeters: elevations[0],
  highMeters: elevations[1],
});

/** How far faults have raised the rock under a point. */
function offsetAt({faults}: Planet, point: Vec3): number {
  const {x, y, z} = onGround(point);
  return faultOffset(faults, x, y, z);
}

function featureOf(planet: Planet, name: string): Feature {
  const {id} = named(planet, name);
  return queryFeatures({...column(), centre: at(2, 45, 0), radiusMeters: 1e6}, FEATURE_TYPES, ALL_AGES, planet).find(found => found.id === id)!;
}

/** Places every 2 m in and around the caves that lie inside a cavity's shape as the volume has it. */
function insideOf(planet: Planet, name: string): Vec3[] {
  const placed = named(planet, name);
  const found: Vec3[] = [];
  for (let east = 40; east <= 260; east += 2) {
    for (let north = -60; north <= 40; north += 2) {
      const ground = onGround(at(0.86 + north / 111_195, 45 + east / 111_195, 0));
      for (let elevation = 140; elevation <= 290; elevation += 2) {
        if (openDistance(placed, placed.at(ground.x, ground.y, ground.z, elevation), elevation) < 0) {
          found.push(scaleVector(ground, 1 + elevation / RADIUS));
        }
      }
    }
  }
  return found;
}

/** Volume of water in some bricks, in cubic metres. */
function water(ids: readonly BrickId[], context: VolumeContext): number {
  let voxels = 0;
  for (const id of ids) for (const code of requestBrick(id, ['fluid'], context).fluid!) if (code !== 0) voxels++;
  return voxels * context.planet.parameters.voxelMeters ** 3;
}

function bricksOf(planet: Planet, name: string): BrickId[] {
  return cavityBricks(column(), {...planet, deposits: [named(planet, name)]});
}

describe('the fixture', () => {
  test('has one fault younger than every deposit, which moves rock the slice leaves in place', () => {
    const {snapshot} = lifted.planet;
    expect(snapshot.events).toHaveLength(slice.snapshot.events.length + 1);
    expect(snapshot.events.slice(0, -1)).toEqual([...slice.snapshot.events]);
    expect(snapshot.deposits).toEqual(slice.snapshot.deposits);
    expect(lifted.planet.deposits.map(({id}) => id)).toEqual(slice.deposits.map(({id}) => id));
  });

  test('cuts the cave and the vein, and lifts the flooded cavity whole; the other cut parts that one', () => {
    const sides = (context: VolumeContext, name: string): number[] => {
      const offsets = insideOf(context.planet, name).map(point => offsetAt(context.planet, point));
      return [Math.min(...offsets), Math.max(...offsets)].map(offset => Math.round(offset / YOUNG_THROW_METERS));
    };
    expect(sides(lifted, 'Drained cave')).toEqual([-1, 1]);
    expect(sides(lifted, 'Flooded cavity')).toEqual([1, 1]);
    expect(sides(parted, 'Flooded cavity')).toEqual([-1, 1]);
    const veinAt = (longitude: number): number => offsetAt(lifted.planet, place(2.67, longitude));
    expect(veinAt(THROUGH_VEIN - 1e-3)).toBeLessThan(-39);
    expect(veinAt(THROUGH_VEIN + 1e-3)).toBeGreaterThan(39);
  });
});

describe('a flooded cavity that a younger fault has lifted over the water table', () => {
  const {planet} = lifted;
  // Into the roof of its chamber, which stood at 196.5 m and stands 40 m higher.
  const roof = sphere(at(0.8602248, 45.0017988, 243.5), 3);
  const bricks = bricksOf(planet, 'Flooded cavity');
  const natural = water(bricks, lifted);

  test('keeps its water when it is dug into, as one that lay there from the start does', () => {
    const {edits, results} = dig(lifted, [roof]);
    const {volumeM3, levelMeters, networks} = edits.bodies[0]!;
    expect(networks).toEqual([named(planet, 'Flooded cavity').id]);
    expect(natural).toBeGreaterThan(1_000);
    expect(volumeM3).toBeCloseTo(natural, 6);
    expect(levelMeters).toBeGreaterThan(235);
    expect(levelMeters).toBeLessThan(242.5);
    const all = new Map([...bricks, ...results[0]!.bricks].map(id => [brickIdToString(id), id]));
    expect(Math.abs(water([...all.values()], {...lifted, edits}) - natural)).toBeLessThan(0.02 * natural);
  }, 60_000);
});

test('a flooded cavity whose floor minerals have raised over the water table keeps its water', () => {
  // Its shape reaches down to 204.5 m, under the table, but calcite fills it up to 209 m.
  const data = structuredClone(SLICE_DATA.snapshot) as unknown as {
    deposits: {name: string; shape: {nodes: {elevationMeters: number}[]}; fill: unknown[]}[];
  };
  const cavity = data.deposits.find(({name}) => name === 'Flooded cavity')!;
  for (const node of cavity.shape.nodes) node.elevationMeters += 14;
  // Levels are those of step 124; the rock has risen 8 m since.
  cavity.fill.push({step: 124, substance: 'calcite', levelMeters: 201});
  const planet = openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE);
  const context: VolumeContext = {...surfaceContext(planet, new Map()), naturalBricks: new Map()};
  const {body} = applyEdit(sphere(at(0.8602248, 45.0017988, 217.5), 3), context);
  expect(body!.volumeM3!).toBeGreaterThan(500);
  expect(body!.levelMeters).toBeGreaterThan(TABLE + 2);
}, 30_000);

describe('what a search assumes of the faults around a place', () => {
  // A bent trace, a short reach, and a second fault that crosses the first.
  const [a, b, c, d, e] = [[1, 45], [1.02, 45.01], [1.01, 45.03], [1.03, 45.02], [1, 45.015]].map(([lat, lon]) => at(lat!, lon!, 0)) as [Vec3, Vec3, Vec3, Vec3, Vec3];
  const event = {step: 1, ordinal: 0};
  const faults = [
    {event, trace: [a, b, c], throwMeters: 40, reachMeters: 1_500},
    {event, trace: [d, e], throwMeters: 25, reachMeters: 600},
  ];

  test('holds every offset in the disc, past the ends and bends of a trace too, and is tight away from them', () => {
    const random = randomSequence(19);
    const counts = {parted: 0, whole: 0};
    for (let i = 0; i < 1_500; i++) {
      const [latitude, longitude] = [0.985 + random() * 0.06, 44.985 + random() * 0.06];
      const within = 1 + random() * random() * 400;
      const {low, high, parted} = offsetRange(faults, at(latitude, longitude, 0), within);
      counts[parted ? 'parted' : 'whole']++;
      for (let k = 0; k < 40; k++) {
        const [angle, out] = [random() * 2 * Math.PI, Math.sqrt(random()) * within * 0.999];
        const {x, y, z} = at(latitude + (out * Math.sin(angle)) / 111_195, longitude + (out * Math.cos(angle)) / 111_195, 0);
        const offset = faultOffset(faults, x, y, z);
        if (!(offset >= low - 1e-9 && offset <= high + 1e-9)) throw new Error(`${offset} is outside ${low} to ${high}`);
      }
      // The steepest fading of both faults over the width of the disc.
      if (!parted) expect(high - low).toBeLessThan(2 * within * 1.5 * (40 / 1_500 + 25 / 600) + 1e-9);
    }
    expect(Math.min(counts.parted, counts.whole)).toBeGreaterThan(100);
  });

  test('of no fault, or of one out of reach, is nothing', () => {
    expect(offsetRange([], a, 100)).toEqual({low: 0, high: 0, parted: false});
    expect(offsetRange(faults, at(0, 45, 0), 100)).toEqual({low: 0, high: 0, parted: false});
  });
});

test('a passage that crosses a bent fault twice and runs on past its reach is right all along', () => {
  // 1.1 km of passage from one end of the caves' hill to the other, and a fault bent like a V over it.
  const {frames} = slice;
  const formed = (latitude: number, longitude: number): [number, number] => {
    const {x, y, z} = frames.toCrustFrame(place(latitude, longitude), 2, 124)!.direction;
    return [Math.atan2(z, Math.hypot(x, y)), Math.atan2(y, x)].map(angle => (angle * 180) / Math.PI) as [number, number];
  };
  const data = structuredClone(SLICE_DATA.snapshot) as unknown as {
    events: unknown[];
    deposits: {name: string; shape: {nodes: unknown[]; links: number[][]}}[];
  };
  data.events.push({
    kind: 'fault',
    id: {step: 124, ordinal: 1},
    crust: 2,
    trace: [formed(0.863, 45.003), formed(0.859, 45.005), formed(0.863, 45.007)],
    throwMeters: 20,
    reachMeters: 250,
  });
  const cavity = data.deposits.find(({name}) => name === 'Flooded cavity')!;
  cavity.shape.nodes = [45.0005, 45.0105].map(longitude => ({point: formed(0.86, longitude), elevationMeters: 150, radiusMeters: 3}));
  cavity.shape.links = [[0, 1]];
  const planet = openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE);
  const {pieces} = featureOf(planet, 'Flooded cavity');
  expect(pieces).toHaveLength(3);
  const placed = named(planet, 'Flooded cavity');
  for (const {points, lowMeters, highMeters} of pieces) {
    for (let i = 1; i < points.length; i++) {
      for (let k = 0; k <= 8; k++) {
        const [p, q] = [points[i - 1]!, points[i]!];
        const point = {x: p.x + ((q.x - p.x) * k) / 8, y: p.y + ((q.y - p.y) * k) / 8, z: p.z + ((q.z - p.z) * k) / 8};
        const [{x, y, z}, elevation] = [onGround(point), elevationOf(point)];
        // On the middle line, to within what straight pieces may miss.
        expect(openDistance(placed, placed.at(x, y, z, elevation), elevation)).toBeLessThan(-2.7);
        expect(elevation - 2.7).toBeGreaterThan(lowMeters);
        expect(elevation + 2.7).toBeLessThan(highMeters);
        const bounds = {centre: {x, y, z}, radiusMeters: 1, lowMeters: elevation - 1, highMeters: elevation + 1};
        expect(queryFeatures(bounds, ['cavity'], ALL_AGES, planet).map(({id}) => id)).toContain(placed.id);
      }
    }
  }
});

describe('features of deposits a younger fault has moved', () => {
  test('lift the flooded cavity whole: the same lines, 40 m higher', () => {
    const [before, after] = [featureOf(slice, 'Flooded cavity'), featureOf(lifted.planet, 'Flooded cavity')];
    expect(after.pieces).toHaveLength(before.pieces.length);
    after.pieces.forEach((piece, i) => {
      const old = before.pieces[i]!;
      expect(piece.points).toHaveLength(old.points.length);
      expect(piece.lowMeters - old.lowMeters).toBeCloseTo(YOUNG_THROW_METERS, 0);
      expect(piece.highMeters - old.highMeters).toBeCloseTo(YOUNG_THROW_METERS, 0);
      piece.points.forEach((point, k) => {
        expect(elevationOf(point) - elevationOf(old.points[k]!)).toBeCloseTo(offsetAt(lifted.planet, point), 6);
        expect(point.radiusMeters).toBe(old.points[k]!.radiusMeters);
      });
    });
  });

  // Two of the cave's passages cross the fault, and one of the cavity's.
  test.each([['Drained cave', lifted, 2], ['Flooded cavity', parted, 1]] as const)(
    'split the %s at the fault, right on both sides',
    (name, {planet}, crossings) => {
      const [before, after] = [featureOf(slice, name), featureOf(planet, name)];
      expect(after.pieces).toHaveLength(before.pieces.length + crossings);
      // Every point lies on the axis of the open space the volume has there, and no piece spans the fault.
      const placed = named(planet, name);
      for (const {points} of after.pieces) {
        expect(new Set(points.map(point => Math.sign(offsetAt(planet, point)))).size).toBe(1);
        for (const point of points) {
          const {x, y, z} = onGround(point);
          const elevation = elevationOf(point);
          expect(openDistance(placed, placed.at(x, y, z, elevation), elevation)).toBeLessThan(0.05 - point.radiusMeters);
        }
      }
      // The two ends at the cut are one place, twice the throw apart.
      const cut = after.pieces.findIndex(({points}, i) => {
        const next = after.pieces[i + 1];
        const end = points[points.length - 1]!;
        return next !== undefined && Math.abs(elevationOf(end) - elevationOf(next.points[0]!)) > YOUNG_THROW_METERS;
      });
      const [one, other] = [after.pieces[cut]!, after.pieces[cut + 1]!];
      const [end, start] = [one.points[one.points.length - 1]!, other.points[0]!];
      const [a, b] = [onGround(end), onGround(start)];
      expect(length3(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-3);
      expect(elevationOf(start) - elevationOf(end)).toBeCloseTo(2 * YOUNG_THROW_METERS, 1);
    },
  );

  test.each([['Drained cave', lifted], ['Flooded cavity', lifted], ['Flooded cavity', parted]] as const)(
    'are found at every place inside the %s, and only near it',
    (name, {planet}) => {
      const {id} = named(planet, name);
      const {pieces} = featureOf(planet, name);
      const places = insideOf(planet, name);
      expect(places.length).toBeGreaterThan(200);
      const finds = (point: Vec3, elevation: number): boolean =>
        queryFeatures(
          {centre: onGround(point), radiusMeters: 1, lowMeters: elevation - 1, highMeters: elevation + 1},
          ['cavity'],
          ALL_AGES,
          planet,
        ).some(found => found.id === id);
      let missed = 0;
      for (const point of places) {
        const elevation = elevationOf(point);
        if (!finds(point, elevation)) missed++;
        // A piece says so too, at the elevation it has on this side of the fault.
        expect(pieces.some(({lowMeters, highMeters}) => lowMeters - 0.1 <= elevation && elevation <= highMeters + 0.1)).toBe(true);
      }
      expect(missed).toBe(0);
      // Not where it was before the fault, nor where the far side has it. Within the query's own margin of
      // the fault both sides count.
      const fault = planet === parted.planet ? THROUGH_CAVITY : THROUGH_CAVE;
      const clear = places.filter(({x, y}) => Math.abs((Math.atan2(y, x) * 180) / Math.PI - fault) * 111_195 > 3);
      for (const point of clear.filter((_, i) => i % 50 === 0)) {
        const offset = offsetAt(planet, point);
        for (const away of [offset, 2 * offset]) expect(finds(point, elevationOf(point) - away)).toBe(false);
      }
    },
    30_000,
  );

  test('split the vein at the fault, each half between its own elevations, and ore lies where they say', () => {
    const [before, after] = [featureOf(slice, 'Split vein'), featureOf(lifted.planet, 'Split vein')];
    expect(before.pieces.map(({crust}) => crust)).toEqual([2, 3]);
    expect(after.pieces.map(({crust}) => crust)).toEqual([2, 2, 3]);
    const [west, east, beyond] = after.pieces as [FeaturePiece, FeaturePiece, FeaturePiece];
    // Beyond the rift nothing has moved.
    expect(beyond).toEqual(before.pieces[1]!);
    const {lowMeters: low, highMeters: high} = before.pieces[0]!;
    // Each half reaches from the fault, where its rock has moved by the whole throw, to where it has not moved.
    expect([west.lowMeters, west.highMeters, east.lowMeters, east.highMeters].map(Math.round)).toEqual(
      [low - YOUNG_THROW_METERS, high, low, high + YOUNG_THROW_METERS].map(Math.round),
    );
    const {points} = west;
    const end = points[points.length - 1]!;
    expect(Math.atan2(end.y, end.x) * (180 / Math.PI)).toBeCloseTo(THROUGH_VEIN, 5);
    // The top of the ore, 20 m to each side of the cut along the vein.
    const top = (from: Vec3, towards: Vec3): number => {
      const far = length3(towards.x - from.x, towards.y - from.y, towards.z - from.z);
      const t = 20 / far;
      const {x, y, z} = onGround({x: from.x + (towards.x - from.x) * t, y: from.y + (towards.y - from.y) * t, z: from.z + (towards.z - from.z) * t});
      const placed = named(lifted.planet, 'Split vein');
      let highest = -Infinity;
      for (let elevation = 1_100; elevation < 1_350; elevation += 0.5) {
        // The vein leans, so the ore at its top is not above its line: look across it.
        for (let aside = -400; aside <= 400; aside += 2) {
          const place = onGround({x, y, z: z + aside});
          if (placed.at(place.x, place.y, place.z, elevation)!.distanceMeters < 0) highest = elevation;
        }
      }
      return highest;
    };
    expect(top(end, points[points.length - 2]!)).toBeCloseTo(west.highMeters - YOUNG_THROW_METERS, -1);
    expect(top(east.points[0]!, east.points[1]!)).toBeCloseTo(east.highMeters, -1);
  });

  test('leave the slice itself, which has no younger fault, exactly the bytes it had', () => {
    // The hashes are those of the code before features followed younger faults.
    for (const [latitude, longitude, level, hash] of [
      [0.8602, 45.0017, 12, '46187a4be577b014d85496bf359e271d22c24c3bea0d6b7f2c24a4a88b6e16a6'],
      [2.67, 45.6, 9, 'b52ec8943f6c964dbd90f6636fa371aae8ee54727bd09628be3e5363b7be8878'],
      [2, 45, 3, '7a5480e9a3f71830ee97b3bd76d1142ecb05f7bee5fd24b4675fac8ee97c756b'],
    ] as const) {
      const product = requestFeatures(cellAt(place(latitude, longitude), level), slice);
      expect(product.features.length).toBeGreaterThan(0);
      expect(contentHash(encodeProduct(product))).toBe(hash);
    }
  });
});

test('cavity bricks of a cavity in two halves miss none that it opens, and are not listed between the halves', () => {
  const {planet} = parted;
  const listed = bricksOf(planet, 'Flooded cavity');
  let [open, idle] = [0, 0];
  for (const id of listed) {
    if (requestBrick(id, ['fluid'], parted).fluid!.some(code => code !== 0)) open++;
    else idle++;
  }
  expect(open).toBeGreaterThan(20);
  expect(idle).toBeLessThan(2 * open);
  const found = new Set(listed.map(brickIdToString));
  const {brickVoxels, voxelMeters} = planet.parameters;
  const meters = brickVoxels * voxelMeters;
  for (const {x, y, z} of insideOf(planet, 'Flooded cavity')) {
    const [i, j, k] = [x, y, z].map(value => Math.floor(value / meters)) as [number, number, number];
    expect(found.has(brickIdToString({level: listed[0]!.level, i, j, k}))).toBe(true);
  }
}, 30_000);

describe('a dig beside a fault that parts a flooded cavity', () => {
  // The fault passes 11 m west of the chamber's middle: the raised part stands at 230 to 242 m on its
  // east side, and 80 m lower on its west side.
  const {planet} = parted;
  const axis = 0.86 + (0.0002248 * (THROUGH_CAVITY - 45.0013491)) / (45.0017988 - 45.0013491);
  const beside = (metersEast: number, elevation: number, radiusMeters: number): DigOperation =>
    sphere(at(axis, THROUGH_CAVITY + metersEast / 111_195, elevation), radiusMeters);
  const opens = (operation: DigOperation): boolean => {
    const {centre, radiusMeters} = operation;
    const {voxelMeters} = planet.parameters;
    // Voxel by voxel, from the volume before the dig.
    return applyEdit(operation, parted).bricks.some(id => {
      const voxels = voxelCentres(id, parted).filter(
        ({x, y, z}) => length3(x - centre.x, y - centre.y, z - centre.z) < radiusMeters - voxelMeters,
      );
      return voxels.length > 0 && sampleVolumeBatch(voxels, ['fluid'], parted).fluid!.some(code => code !== 0);
    });
  };

  test.each([
    ['reaches over the fault into the raised half', beside(-1, 236, 3), true],
    ['reaches over the fault into the sunken half', beside(1, 156, 3), true],
    ['stays in the rock beside the raised half', beside(-5, 236, 3), false],
    ['stays in the rock beside the sunken half', beside(5, 156, 3), false],
  ] as const)('opens it exactly when the dig %s', (_what, operation, expected) => {
    expect(opens(operation)).toBe(expected);
    expect(applyEdit(operation, parted).body !== null).toBe(expected);
  });
});

test('PROVISIONAL, until sprint 19 splits networks: a cavity in two halves still counts as one space', () => {
  // A network has one ID and one level, however far a fault has moved its halves apart. The dig is
  // in the sunken half, which does reach the water table; the raised half, 80 m higher with rock between,
  // empties with it. Sprint 19 decides what the halves are called; this test should then fail.
  const {planet} = parted;
  const {id} = named(planet, 'Flooded cavity');
  const bricks = bricksOf(planet, 'Flooded cavity');
  const raised = bricks.filter(brick => voxelCentres(brick, parted).every(centre => elevationOf(centre) > TABLE + 1));
  expect(water(raised, {...parted, edits: NO_EDITS})).toBeGreaterThan(1_000);
  const {edits} = dig(parted, [sphere(at(0.8600754, 45.0015, 156.8), 2)]);
  expect(edits.bodies).toHaveLength(1);
  expect(edits.bodies[0]!.networks).toEqual([id]);
  expect(edits.bodies[0]!.volumeM3).toBeNull();
  expect(edits.bodies[0]!.levelMeters).toBeCloseTo(TABLE, 1);
  expect(water(raised, {...parted, edits})).toBe(0);
}, 60_000);

test('the rock of the faulted slice is what its features say: no ore or cave is left behind', () => {
  // The chamber of the flooded cavity: rock where it was, open and wet where it is.
  const [was, is] = [196.5, 236.5].map(elevation => at(0.8602248, 45.0017988, elevation)) as [Vec3, Vec3];
  const {material, fluid} = sampleVolumeBatch([was, is], ['material', 'fluid'], lifted);
  expect([...material!]).toEqual([materialCode('limestone'), 0]);
  expect([...fluid!]).toEqual([0, 1]);
});
