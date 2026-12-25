// The drained cave and the flooded cavity: one code path, two descriptors.
import {describe, expect, test} from 'bun:test';
import {
  FLUID_NAMES,
  MATERIAL_NAMES,
  VOLUME_CHANNELS,
  applyDeposits,
  depositedRock,
  length3,
  materialCode,
  openDistance,
  openPlanet,
  pointDirection,
  readSnapshot,
  sampleVolumeBatch,
  scaleVector,
  surfaceContext,
  type PlacedDeposit,
  type Vec3,
} from '@planet/core';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE} from '../fixtures/slice/index.ts';
import {sliceContext} from '../fixtures/slice/places.ts';
import {RADIUS} from '../partition/helpers.ts';

const context = sliceContext();
const {planet} = context;
const named = (deposits: readonly PlacedDeposit[], name: string): PlacedDeposit =>
  deposits.find(({deposit}) => deposit.name === name)!;
const cave = named(planet.deposits, 'Drained cave');
const cavity = named(planet.deposits, 'Flooded cavity');

/** The middle of a deposit's widest node, today. */
function heart({links}: PlacedDeposit): Vec3 {
  const widest = [...links].sort((a, b) => b.widthMeters - a.widthMeters)[0]!;
  return scaleVector(widest.from, 1 + (widest.lowMeters + widest.highMeters) / 2 / RADIUS);
}

function sample(point: Vec3): Record<string, number | string> {
  const {density, material, fluid, cavity: open, saturation} = sampleVolumeBatch([point], VOLUME_CHANNELS, context);
  return {
    density: density![0]!,
    material: MATERIAL_NAMES[material![0]!]!,
    fluid: FLUID_NAMES[fluid![0]!]!,
    cavity: open![0]!,
    saturation: saturation![0]!,
  };
}

describe('the two cavities', () => {
  test('are open; one is dry and the other full of water', () => {
    expect(sample(heart(cave))).toEqual({density: 0, material: 'void', fluid: 'none', cavity: 1, saturation: 0});
    expect(sample(heart(cavity))).toEqual({density: 0, material: 'void', fluid: 'water', cavity: 1, saturation: 1});
  });

  test('have rock around them, dry above the water table and saturated below it', () => {
    const {x, y, z} = heart(cave);
    const above = scaleVector({x, y, z}, 1 - 15 / length3(x, y, z));
    expect(sample(above)).toMatchObject({density: 1, material: 'limestone', cavity: 0, saturation: 0});
    const below = heart(cavity);
    expect(sample(scaleVector(below, 1 - 15 / RADIUS))).toMatchObject({material: 'limestone', cavity: 0, saturation: 1});
  });

  test('swap contents when their fill histories are swapped, and nothing else about them changes', () => {
    const swapped = structuredClone(SLICE_DATA.snapshot) as unknown as {deposits: {name: string; fill: unknown[]}[]};
    const [a, b] = ['Drained cave', 'Flooded cavity'].map(name => swapped.deposits.find(d => d.name === name)!);
    // Each keeps its own steps; only what came in differs.
    a!.fill = [{step: 118, substance: 'water', levelMeters: null}];
    b!.fill = [{step: 124, substance: 'water', levelMeters: null}, {step: 124, substance: 'air', levelMeters: null}];
    const other = surfaceContext(openPlanet(SLICE_DESCRIPTOR, readSnapshot(swapped), SLICE_DRAINAGE));
    const points = [heart(cave), heart(cavity)];
    const before = sampleVolumeBatch(points, VOLUME_CHANNELS, context);
    const after = sampleVolumeBatch(points, VOLUME_CHANNELS, other);
    expect(after).toEqual({...before, fluid: before.fluid!.slice().reverse(), saturation: before.saturation!.slice().reverse()});
  });
});

describe('storage and fill, on one shape', () => {
  /** The vein's own shape with another storage type and history, seen where its trace bends. */
  const inside = (storage: string, substance: string): ReturnType<typeof depositedRock> => {
    type Draft = {name: string; storage: string; shape: {trace: [number, number][]}; fill: unknown[]};
    const data = structuredClone(SLICE_DATA.snapshot) as unknown as {deposits: Draft[]};
    const changed = data.deposits.find(({name}) => name === 'Split vein')!;
    changed.storage = storage;
    changed.fill = [{step: 45, substance, levelMeters: null}];
    const other = openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE);
    const {direction, upliftMeters} = other.frames.toPresent(1, 45, pointDirection(changed.shape.trace[1]!));
    const {x, y, z} = scaleVector(direction, RADIUS);
    const rock = depositedRock();
    applyDeposits([named(other.deposits, 'Split vein')], materialCode('limestone'), x, y, z, upliftMeters, 0.5, rock);
    return rock;
  };

  test('a solid deposit replaces the rock, a pore deposit fills it, and a filled cavity is rock again', () => {
    expect(inside('solid', 'ore')).toMatchObject({material: materialCode('ore'), density: 128, cavity: null, pore: -1});
    expect(inside('pore', 'water')).toMatchObject({material: materialCode('limestone'), density: 128, cavity: null, pore: 1});
    expect(inside('cavity', 'calcite')).toMatchObject({material: materialCode('calcite'), density: 128, cavity: null});
    expect(inside('cavity', 'lava')).toMatchObject({material: 0, density: 0, fluid: FLUID_NAMES.indexOf('lava')});
  });
});

test('the distance to a cavity is measured from its wall', () => {
  const middle = heart(cavity);
  const distance = length3(middle.x, middle.y, middle.z);
  const elevation = distance - RADIUS;
  const {x, y, z} = scaleVector(middle, RADIUS / distance);
  expect(openDistance(cavity, cavity.at(x, y, z, elevation), elevation)).toBeCloseTo(-6, 1);
  expect(openDistance(cavity, cavity.at(x, y, z, elevation + 16), elevation + 16)).toBeCloseTo(10, 1);
});
