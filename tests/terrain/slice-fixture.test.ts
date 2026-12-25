// The slice holds what sprint 06 lists, where its README says it is, and refers to itself
// consistently. The core only reads it: whether caves and veins come out of the deposit code
// right is for the volume's tests.
import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  MATERIAL_NAMES,
  RELEASE_PARAMETERS,
  SnapshotError,
  assertNetworkSubBasins,
  cavityBricks,
  cellAt,
  cellBounds,
  depositId,
  faultOffset,
  featureIdFromString,
  networkIdFromString,
  normalizeSeed,
  openPlanet,
  pointDirection,
  readSnapshot,
  requestBrick,
  requestPatch,
  riverInfluence,
  rockAt,
  sampleSurfaceBatch,
  snapshotHash,
  subBasinAt,
  surfaceContext,
  type DepositDescriptor,
  type GeoPoint,
  type Vec3,
} from '@planet/core';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE, SLICE_SNAPSHOT, SLICE_TUNNELS} from '../fixtures/slice/index.ts';
import {volumeContext} from '../fixtures/slice/digging.ts';
import {openFaulted} from '../fixtures/slice/faulted.ts';
import {LOWLAND, UPLAND, place, sliceContext} from '../fixtures/slice/places.ts';
import {RADIUS, angleBetween} from '../partition/helpers.ts';

const context = sliceContext();
const {planet} = context;
const {frames, snapshot, parameters} = planet;
const DEGREE = 180 / Math.PI;

function latitude({z}: Vec3): number {
  return Math.asin(z) * DEGREE;
}

function longitude({x, y}: Vec3): number {
  return Math.atan2(y, x) * DEGREE;
}

function meters(a: Vec3, b: Vec3): number {
  return angleBetween(a, b) * RADIUS;
}

function named(name: string): DepositDescriptor {
  return snapshot.deposits.find(deposit => deposit.name === name)!;
}

/** The nodes of a cavity as they lie today. */
function presentNodes(deposit: DepositDescriptor): {direction: Vec3; elevation: number; radius: number}[] {
  if (deposit.shape.kind !== 'passages') throw new Error('not a cavity');
  return deposit.shape.nodes.map(node => {
    const {direction, upliftMeters} = frames.toPresent(deposit.crust, deposit.owner.event.step, pointDirection(node.point));
    return {direction, elevation: node.elevationMeters + upliftMeters, radius: node.radiusMeters};
  });
}

function heightAt(direction: Vec3): number {
  return sampleSurfaceBatch([direction], ['height'], context).height![0]!;
}

test('it is a dev planet at the profile’s global spacing', () => {
  expect(snapshot.profile).toBe('dev');
  expect(parameters.name).toBe('dev');
  const domain = SLICE_DRAINAGE.domains[1]!;
  const spacings = domain.samples.map(({sample}) => {
    const own = snapshot.samples.find(entry => entry.id === sample)!;
    const others = snapshot.samples.filter(entry => entry.id !== sample);
    return Math.min(...others.map(other => meters(pointDirection(own.point), pointDirection(other.point))));
  });
  const mean = spacings.reduce((a, b) => a + b, 0) / spacings.length;
  expect(mean / planet.globalSpacing).toBeGreaterThan(0.75);
  expect(mean / planet.globalSpacing).toBeLessThan(1.1);
});

describe('plates and events', () => {
  test('both plates have moved, and apart', () => {
    const [vein] = snapshot.deposits;
    const before = pointDirection(vein!.anchor);
    const {direction} = frames.toPresent(1, 45, before);
    expect(meters(before, direction)).toBeGreaterThan(1_000_000);
    // Two points 100 m apart across the rift, at the step it opened, and where they are now.
    const rift = snapshot.events.find(event => event.kind === 'rift')!;
    if (rift.kind !== 'rift') throw new Error('not a rift');
    const from = pointDirection(rift.from);
    const west = frames.toPresent(1, 90, {...from, y: from.y});
    expect(west.crust).toBe(rift.left);
    const centre = pointDirection(rift.to);
    const sides = [-1e-5, 1e-5].map(step => frames.toPresent(1, 90, {x: centre.x - step * centre.y, y: centre.y + step * centre.x, z: centre.z}));
    expect(new Set(sides.map(side => side.crust))).toEqual(new Set([rift.left, rift.right]));
    expect(meters(sides[0]!.direction, sides[1]!.direction)).toBeGreaterThan(20_000);
    expect(meters(sides[0]!.direction, sides[1]!.direction)).toBeLessThan(30_000);
  });

  test('carrying a place forward and back returns to it, through the rift', () => {
    for (const [crust, step] of [[1, 0], [1, 45], [1, 90], [2, 118]] as const) {
      for (const lon of [44, 45.5, 46.4]) {
        const today = place(2.7, lon);
        const back = frames.toCrustFrame(today, crust, step);
        if (crust === 2 && lon > 46) {
          expect(back).toBeNull();
          continue;
        }
        const again = frames.toPresent(crust, step, back!.direction);
        expect(meters(again.direction, today)).toBeLessThan(1e-3);
        expect(again.upliftMeters).toBeCloseTo(back!.upliftMeters, 9);
        expect(again.crust).toBe(frames.crustAt(today));
      }
    }
    // The floor of the rift is younger than the old crust and never was part of it.
    expect(frames.crustAt(place(2.7, 45.9))).toBe(4);
    expect(frames.toCrustFrame(place(2.7, 45.9), 1, 45)).toBeNull();
    expect(() => frames.toPresent(2, 45, place(0, 0))).toThrow(RangeError);
  });

  test('uplift adds up over the crust and its parents', () => {
    expect(frames.toCrustFrame(place(2.7, 45.5), 1, 45)!.upliftMeters).toBe(45 * 4 + 28 * 3 + 7 * 8);
    expect(frames.toCrustFrame(place(2.7, 46.4), 1, 45)!.upliftMeters).toBe(45 * 4 + 35 * 3);
  });

  test('the old fault offsets the rock where it lies today, far from where it formed', () => {
    const fault = snapshot.events.find(event => event.kind === 'fault')!;
    if (fault.kind !== 'fault') throw new Error('not a fault');
    const today = place(0.7, 44.15);
    expect(meters(pointDirection(fault.trace[1]!), today)).toBeGreaterThan(1_000_000);
    const offset = (lon: number): number => {
      const {x, y, z} = place(0.7, lon);
      return faultOffset(planet.faults, x * RADIUS, y * RADIUS, z * RADIUS);
    };
    expect(offset(44.149)).toBeCloseTo(fault.throwMeters, 0);
    expect(offset(44.151)).toBeCloseTo(-fault.throwMeters, 0);
    expect(offset(45)).toBe(0);
    // The base of the sandstone at 480 m stands above and below it.
    const rock = (lon: number, elevation: number): string => {
      const {x, y, z} = place(0.7, lon);
      return MATERIAL_NAMES[rockAt(planet, x * RADIUS, y * RADIUS, z * RADIUS, elevation)]!;
    };
    expect([rock(44.149, 480), rock(44.151, 480)]).toEqual(['limestone', 'sandstone']);
  });

  test('the vein lies on both sides of the rift, one feature with one ID', () => {
    const vein = named('Split vein');
    if (vein.shape.kind !== 'sheet') throw new Error('not a vein');
    const ends = vein.shape.trace.map(point => frames.toPresent(vein.crust, 45, pointDirection(point)));
    expect(new Set(ends.map(end => end.crust))).toEqual(new Set([2, 3]));
    const id = featureIdFromString(depositId(vein, parameters.formationCellLevel));
    expect(id.event).toEqual({step: 45, ordinal: 0});
    expect(id.formationCell).toEqual(cellAt(pointDirection(vein.anchor), parameters.formationCellLevel));
    // Not the cell its anchor lies in today.
    expect(id.formationCell).not.toEqual(cellAt(ends[2]!.direction, parameters.formationCellLevel));
  });
});

describe('caves and tunnels', () => {
  const cave = presentNodes(named('Drained cave'));
  const cavity = presentNodes(named('Flooded cavity'));
  const riverAt = (direction: Vec3): {bedMeters: number; depthMeters: number} => {
    const {x, y, z} = direction;
    return riverInfluence(planet.rivers, x * RADIUS, y * RADIUS, z * RADIUS, 0)!;
  };

  test('the cave opens at the surface, well above the river it formed beside', () => {
    const [mouth, ...inner] = cave;
    expect(Math.abs(heightAt(mouth!.direction) - mouth!.elevation)).toBeLessThan(mouth!.radius);
    for (const {direction, elevation, radius} of inner) expect(heightAt(direction)).toBeGreaterThan(elevation + radius);
    const river = riverAt(mouth!.direction);
    for (const {elevation, radius} of cave) {
      expect(elevation - radius).toBeGreaterThan(river.bedMeters + river.depthMeters + 10);
    }
  });

  test('the flooded cavity lies wholly underground and below the river, within reach of the cave', () => {
    for (const {direction, elevation, radius} of cavity) {
      const river = riverAt(direction);
      expect(elevation + radius).toBeLessThan(river.bedMeters + river.depthMeters);
      expect(heightAt(direction)).toBeGreaterThan(elevation + radius + 10);
    }
    const [a, b] = [cave[2]!, cavity[1]!];
    const apart = Math.hypot(meters(a.direction, b.direction), a.elevation - b.elevation) - a.radius - b.radius;
    expect(apart).toBeGreaterThan(5);
    expect(apart).toBeLessThan(50);
  });

  test('they are one kind of deposit, told apart by descriptor and fill history alone', () => {
    const [a, b] = [named('Drained cave'), named('Flooded cavity')];
    expect([a.storage, a.shape.kind, a.host]).toEqual([b.storage, b.shape.kind, b.host]);
    expect(a.fill[a.fill.length - 1]!.substance).toBe('air');
    expect(b.fill[b.fill.length - 1]!.substance).toBe('water');
  });

  test('both lie in limestone, in the sub-basin their IDs name', () => {
    for (const name of ['Drained cave', 'Flooded cavity']) {
      const deposit = named(name);
      const id = networkIdFromString(depositId(deposit, parameters.formationCellLevel));
      for (const {direction, elevation} of presentNodes(deposit)) {
        expect(subBasinAt(planet, context.refinements, direction)).toEqual({domain: id.domain, subBasin: id.subBasin});
        const {x, y, z} = direction;
        expect(MATERIAL_NAMES[rockAt(planet, x * RADIUS, y * RADIUS, z * RADIUS, elevation)]).toBe(deposit.host);
      }
    }
  });

  test('the edge tunnel starts in the open and crosses the cube edge underground', () => {
    const tunnel = SLICE_TUNNELS.find(({name}) => name === 'Edge tunnel')!;
    const faces = tunnel.path.map(([lat, lon]) => cellAt(place(lat, lon), 0).face);
    expect([faces[0], faces[faces.length - 1]]).toEqual([0, 1]);
    const [first] = tunnel.path;
    expect(Math.abs(heightAt(place(first![0], first![1])) - first![2])).toBeLessThan(tunnel.radiusMeters + 1);
    expect(heightAt(place(0.86, 45))).toBeGreaterThan(219 + tunnel.radiusMeters + 2);
  });

  test('the joining shaft runs from the cave to the flooded cavity', () => {
    const {path} = SLICE_TUNNELS.find(({name}) => name === 'Joining shaft')!;
    for (const [end, node] of [[path[0]!, cave[2]!], [path[path.length - 1]!, cavity[1]!]] as const) {
      expect(meters(place(end[0], end[1]), node.direction)).toBeLessThan(1);
      expect(Math.abs(end[2] - node.elevation)).toBeLessThan(1);
    }
    expect(latitude(cave[0]!.direction)).toBeCloseTo(0.86, 4);
    expect(longitude(cave[0]!.direction)).toBeGreaterThan(45);
  });
});

describe('snapshot data', () => {
  type Draft = {
    profile: string;
    plates: {motion: {steps: number}[]}[];
    crusts: {parent: number | null; plate: number}[];
    events: {id: {step: number}}[];
    deposits: {anchor: number[]; owner: {event: {step: number}; domain?: number; subBasin?: number}; fill: {step: number}[]}[];
    samples: {point: GeoPoint | number[]}[];
  };
  const altered = (change: (draft: Draft) => void): unknown => {
    const draft = structuredClone(SLICE_DATA.snapshot) as unknown as Draft;
    change(draft);
    return draft;
  };

  test('hashes by content, and any change shows', () => {
    const hash = snapshotHash(SLICE_SNAPSHOT);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshotHash(readSnapshot(structuredClone(SLICE_DATA.snapshot)))).toBe(hash);
    expect(snapshotHash(readSnapshot(altered(d => void (d.deposits[0]!.anchor[0]! += 1e-7))))).not.toBe(hash);
  });

  const cases: [string, (draft: Draft) => void, RegExp][] = [
    ['a latitude past the pole', d => void (d.samples[0]!.point = [91, 0]), /samples\[0\]\.point\[0\]/],
    ['another profile', d => void (d.profile = 'release'), /release snapshot/],
    ['motion that does not reach today', d => void (d.plates[0]!.motion[0]!.steps = 80), /covers 115 steps/],
    ['a side of a rift with another parent', d => void (d.crusts[1]!.parent = null), /rift/],
    ['a crust on a plate that does not exist', d => void (d.crusts[1]!.plate = 9), /plate 9/],
    ['two events with one ID', d => void (d.events[1]!.id.step = 20), /two events/],
    ['a deposit without its event', d => void (d.deposits[1]!.owner.event.step = 7), /no event/],
    ['a cave that fills before it forms', d => void (d.deposits[1]!.fill[0]!.step = 3), /out of order/],
    ['a network of a domain that does not exist', d => void (d.deposits[1]!.owner.domain = 99), /domain 99, which does not exist/],
    ['a network of a domain it is not in', d => void (d.deposits[1]!.owner.domain = UPLAND), /names domain 1 but lies in domain 2/],
  ];
  for (const [name, change, message] of cases) {
    test(`refuses ${name}`, () => {
      const open = (): unknown => openPlanet(SLICE_DESCRIPTOR, readSnapshot(altered(change)), SLICE_DRAINAGE);
      expect(open).toThrow(SnapshotError);
      expect(open).toThrow(message);
    });
  }
});

describe('the sub-basins that networks name', () => {
  /** The slice with another sub-basin in the drained cave's ID. */
  const naming = (subBasin: number, seed = SLICE_DESCRIPTOR.seed): ReturnType<typeof openPlanet> => {
    const data = structuredClone(SLICE_DATA.snapshot) as unknown as {deposits: {owner: {subBasin?: number}}[]};
    data.deposits[1]!.owner.subBasin = subBasin;
    return openPlanet({...SLICE_DESCRIPTOR, seed}, readSnapshot(data), SLICE_DRAINAGE);
  };

  test('are the ones the networks lie in, on the slice and with a young fault', () => {
    expect(() => assertNetworkSubBasins(planet, context.refinements)).not.toThrow();
    // A fault of the deposits moves no water, so the refinements are the slice's.
    expect(() => assertNetworkSubBasins(openFaulted(), context.refinements)).not.toThrow();
  });

  test('are refused by the explicit check when they do not exist or lie elsewhere; opening does not look', () => {
    expect(() => assertNetworkSubBasins(naming(9999), context.refinements)).toThrow(/sub-basin 9999 of domain 2, which does not exist/);
    expect(() => assertNetworkSubBasins(naming(64), context.refinements)).toThrow(/sub-basin 64 of domain 2 but lies in 65/);
  });

  test('have other numbers under another seed, which is why opening cannot refuse them', () => {
    const other = naming(65, normalizeSeed('hello'));
    const {direction} = presentNodes(named('Drained cave'))[0]!;
    const {refinements} = surfaceContext(other, new Map());
    expect(subBasinAt(other, refinements, direction)!.subBasin).not.toBe(65);
    expect(() => assertNetworkSubBasins(other, refinements)).toThrow(SnapshotError);
  });
});

describe('the profile and the cost', () => {
  test('the dev parameters are the ones of the profiles table in docs/numbers.md', () => {
    const text = readFileSync(resolve(import.meta.dir, '../../docs/numbers.md'), 'utf8');
    const table = text.slice(text.indexOf('## Profiles'), text.indexOf('## Derived constraints'));
    const rows = new Map(table.split('\n').filter(line => line.startsWith('|')).map(line => {
      const cells = line.split('|').map(cell => cell.trim());
      return [cells[1]!, {release: cells[2]!, dev: cells[4]!}] as const;
    }));
    const amount = (cell: string): number => Number(/[\d.,]+/.exec(cell)![0].replaceAll(',', ''));
    const fields = [
      ['Global samples per domain', 'globalSamplesPerDomain', 1],
      ['Domain area', 'domainAreaKm2', 1],
      ['Domain-tier spacing', 'domainSpacingMeters', 1_000],
      ['Domain job samples', 'domainJobSamples', 1],
      ['Sub-basin area', 'subBasinAreaKm2', 1],
      ['Sub-basin spacing', 'subBasinSpacingMeters', 1],
      ['Sub-basin job samples', 'subBasinJobSamples', 1],
    ] as const;
    for (const [row, field, unit] of fields) {
      expect([row, parameters[field]]).toEqual([row, Math.round(amount(rows.get(row)!.dev) * unit)]);
      expect([row, RELEASE_PARAMETERS[field]]).toEqual([row, Math.round(amount(rows.get(row)!.release) * unit)]);
    }
    expect(rows.get('Quantity')!.dev).toContain('60,000');
    expect(parameters.globalSamples).toBe(60_000);
    // The jobs have the release sizes, to the rounding of the table: refinement.test.ts counts them.
    expect(Math.abs(parameters.domainJobSamples / RELEASE_PARAMETERS.domainJobSamples - 1)).toBeLessThan(0.05);
    expect(parameters.subBasinJobSamples).toBe(RELEASE_PARAMETERS.subBasinJobSamples);
  });

  test('is generated from its files in seconds, on one thread', () => {
    // Processor time, not the clock: the other tests run beside this one and take turns with it.
    const started = process.cpuUsage();
    const fresh = volumeContext();
    const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = parameters;
    const levels = [domainCutOffLevel - 1, domainCutOffLevel, subBasinCutOffLevel - 1, subBasinCutOffLevel, finestPatchLevel];
    const caves = place(0.86, 45.00055);
    for (const level of levels) requestPatch(cellAt(caves, level), ['height', 'material'], fresh);
    const bricks = cavityBricks(cellBounds(fresh.planet, cellAt(caves, parameters.formationCellLevel)), fresh.planet);
    expect(bricks.length).toBeGreaterThan(50);
    for (const id of bricks) requestBrick(id, ['material', 'density', 'fluid'], fresh);
    // Both domains, and so every tier on both sides of their divide.
    for (const id of [UPLAND, LOWLAND]) fresh.refinements.domain(id);
    const {user, system} = process.cpuUsage(started);
    expect((user + system) / 1_000).toBeLessThan(15_000);
  }, 60_000);
});
