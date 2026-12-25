// The slice as the viewer streams and draws it, against a real service and without a graphics card: the
// fixed arrangement of levels, joins without a gap, caves, and digging through the edit queue.
//
// The checks are the ones the page runs on itself (src/viewer/checks/slice.ts).
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import {
  brickOffset,
  cellAt,
  cellNeighbors,
  cellSolidAngle,
  DEV_PARAMETERS,
  DEV_SEED,
  patchIdToString,
  pointDirection,
  RELEASE_PARAMETERS,
  requestBrick,
  type BrickId,
  type BrickProduct,
  type PatchId,
  type Vec3,
} from '@planet/core';
import {MemoryEditStorage, MemoryTabs, ProductClient} from '@planet/client';
import {DEVELOPMENT_CALLER, startService, type Service} from '@planet/service';
import {checkCutOffs, checkJoins, checkPlaces, checkViewerDig, checkWalls} from '../../src/viewer/checks/slice.ts';
import {brickGeometry} from '../../src/viewer/streaming/brick-geometry.ts';
import {cutOffPairs, planAround, type PlannedPatch} from '../../src/viewer/streaming/plan.ts';
import {FixedLevelStream} from '../../src/viewer/streaming/stream.ts';
import {SliceView} from '../../src/viewer/streaming/view.ts';
import {patchGeometry} from '../../src/viewer/streaming/patch-geometry.ts';
import {formatPlace, parseLevel, parsePlace} from '../../src/viewer/src/place.ts';
import {volumeContext} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';
import {PLANET_DATA} from '../service/digging.ts';
import {slicePatch} from './patches.ts';

const CAVES = place(0.86, 45.00055);

describe('the plan', () => {
  // The caves, a cube corner, a pole, a place on a divide of cells at every level, and somewhere.
  const places = [CAVES, {x: 1, y: 1, z: 1}, place(90, 0), {x: 1, y: 0, z: 0}, place(-33.3, 151.2)];

  test('covers the planet once, whatever the place and level', () => {
    for (const centre of places) {
      for (const level of [1, 5, 8, 17]) {
        const {patches} = planAround(centre, level, DEV_PARAMETERS);
        // Cells either nest or do not overlap, so an area of 4π and no nesting is a cover.
        let area = 0;
        for (const {id} of patches.values()) {
          area += cellSolidAngle(id.level);
          for (let up = 1; up <= id.level; up++) {
            expect(patches.has(patchIdToString({face: id.face, level: id.level - up, x: id.x >> up, y: id.y >> up}))).toBe(false);
          }
        }
        expect(area).toBeCloseTo(4 * Math.PI, 9);
        expect(patches.has(patchIdToString(cellAt(centre, level)))).toBe(true);
      }
    }
  });

  test('never has patches touch, not even at a corner, that are more than one level apart', () => {
    for (const centre of places) {
      const {patches} = planAround(centre, 17, DEV_PARAMETERS);
      for (const {id} of patches.values()) {
        for (const next of cellNeighbors(id)) {
          if (next.kind !== 'cell') continue;
          // Whatever is drawn beyond, that cell is a patch, part of a larger one, or split into finer ones.
          const levels = [...patches.values()].filter(({id: other}) => within(other, next.id) || within(next.id, other)).map(({id: other}) => other.level);
          const touching = levels.filter(level => level <= id.level);
          expect(levels.length).toBeGreaterThan(0);
          for (const level of touching) expect(id.level - level).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test('has both sides of each tier cut-off, read from the profile', () => {
    const moved = {...DEV_PARAMETERS, domainCutOffLevel: 4, subBasinCutOffLevel: 11};
    expect(cutOffPairs(moved)).toEqual([[3, 4], [10, 11]]);
    for (const parameters of [DEV_PARAMETERS, RELEASE_PARAMETERS, moved]) {
      const levels = new Set([...planAround(CAVES, parameters.finestPatchLevel, parameters).patches.values()].map(({id}) => id.level));
      for (const level of cutOffPairs(parameters).flat()) expect(levels).toContain(level);
    }
  });

  test('refuses a level no patch is drawn at', () => {
    for (const level of [0, 18, 2.5]) expect(() => planAround(CAVES, level, DEV_PARAMETERS)).toThrow(RangeError);
  });
});

type Cell = {readonly face: number; readonly level: number; readonly x: number; readonly y: number};
function within(id: Cell, cell: Cell): boolean {
  const up = id.level - cell.level;
  return up >= 0 && id.face === cell.face && id.x >> up === cell.x && id.y >> up === cell.y;
}

describe('the address', () => {
  test('names a place and a level, or is refused', () => {
    expect(parsePlace('10.5,-20,300')).toEqual({point: [10.5, -20], elevation: 300});
    expect(parsePlace('0,0').elevation).toBeNull();
    for (const bad of ['', '1', '1,', '91,0', '0,181', 'a,b', '1,2,3,4']) expect(() => parsePlace(bad)).toThrow(/\?at=/);
    expect(parseLevel(null, DEV_PARAMETERS)).toBe(17);
    expect(parseLevel('8', DEV_PARAMETERS)).toBe(8);
    for (const bad of ['0', '18', '1.5', '', '-3']) expect(() => parseLevel(bad, DEV_PARAMETERS)).toThrow(/\?level=/);
    expect(formatPlace(pointDirection([10.5, -20]))).toBe('10.5000, -20.0000');
  });
});

describe('the triangles of a patch', () => {
  const RADIUS = DEV_PARAMETERS.planetRadiusMeters;
  const alone = (id: PatchId): PlannedPatch => ({id, coarserEdges: new Set(), coarserCorners: new Set()});

  test('lie in its own cell on every face, at its heights, and face outwards', () => {
    const quads = 8;
    for (const id of [0, 1, 2, 3, 4, 5].map(face => ({face, level: 1, x: 1, y: 0})).concat({face: 4, level: 2, x: 3, y: 0}, {face: 5, level: 5, x: 0, y: 17})) {
      const product = slicePatch(id, quads);
      const {anchor, positions, indices} = patchGeometry(product, alone(id), RADIUS, false);
      const at = (index: number): Vec3 => ({x: anchor.x + positions[index * 3]!, y: anchor.y + positions[index * 3 + 1]!, z: anchor.z + positions[index * 3 + 2]!});
      product.height!.forEach((height, index) => {
        const {x, y, z} = at(index);
        expect(Math.abs(Math.hypot(x, y, z) - RADIUS - height)).toBeLessThan(1);
        const [column, row] = [index % (quads + 1), Math.floor(index / (quads + 1))];
        if (column % quads !== 0 && row % quads !== 0) expect(patchIdToString(cellAt({x, y, z}, id.level))).toBe(patchIdToString(id));
      });
      expect(indices.length).toBe(quads * quads * 6);
      for (let index = 0; index < indices.length; index += 3) {
        const [a, b, c] = [at(indices[index]!), at(indices[index + 1]!), at(indices[index + 2]!)];
        expect(a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)).toBeGreaterThan(0);
      }
    }
  });

  test('need heights, and leave open what the bricks show', () => {
    const id = cellAt(CAVES, 17);
    const product = slicePatch(id, 64);
    expect(() => patchGeometry({...product, height: null}, alone(id), RADIUS, false)).toThrow(/height channel/);
    const holed = {...product, material: product.material!.slice().fill(3)};
    holed.material[65 * 10 + 10] = 0;
    // The four quads around an open sample.
    const count = (openings: boolean): number => patchGeometry(holed, alone(id), RADIUS, openings).indices.length;
    expect(count(false) - count(true)).toBe(4 * 6);
  });
});

describe('the walls of a brick', () => {
  const size = {brickVoxels: 8, voxelMeters: 0.5};
  const edge = size.brickVoxels;
  const middle: Vec3 = {x: 4, y: 4, z: 4};
  const RADIUS = 2.5;
  /** Voxels around an open ball that reaches into every brick beside the first. */
  const ball = (id: BrickId): BrickProduct => {
    const density = new Float64Array(edge ** 3);
    density.forEach((_unused, at) => {
      const [x, y, z] = [id.i * edge + (at % edge), id.j * edge + (Math.floor(at / edge) % edge), id.k * edge + Math.floor(at / edge ** 2)].map(
        voxel => (voxel + 0.5) * size.voxelMeters,
      ) as [number, number, number];
      const inside = Math.hypot(x - middle.x, y - middle.y, z - middle.z) - RADIUS;
      density[at] = Math.min(1, Math.max(0, 0.5 + inside / 2));
    });
    return {
      type: 'brick',
      id,
      channels: ['material', 'density', 'fluid'],
      edge,
      density,
      material: Uint8Array.from(density, value => (value >= 0.5 ? 3 : 0)),
      fluid: new Uint8Array(edge ** 3),
    };
  };
  const bricks = [-1, 0, 1, 2].flatMap(k => [-1, 0, 1, 2].flatMap(j => [-1, 0, 1, 2].map(i => ({level: 0, i, j, k}))));

  test('close around an open ball across eight bricks, once, and face inwards', () => {
    const edges = new Map<string, number>();
    let volume = 0;
    for (const id of bricks) {
      const {anchor, positions, indices} = brickGeometry(id, size, (di, dj, dk) => ball(brickOffset(id, di, dj, dk)), () => true);
      const at = (index: number): Vec3 => ({
        x: anchor.x + positions[index * 3]! - middle.x,
        y: anchor.y + positions[index * 3 + 1]! - middle.y,
        z: anchor.z + positions[index * 3 + 2]! - middle.z,
      });
      const name = ({x, y, z}: Vec3): string => [x, y, z].map(value => value.toFixed(4)).join(',');
      for (let index = 0; index < indices.length; index += 3) {
        const [a, b, c] = [at(indices[index]!), at(indices[index + 1]!), at(indices[index + 2]!)];
        for (const point of [a, b, c]) expect(Math.abs(Math.hypot(point.x, point.y, point.z) - RADIUS)).toBeLessThan(0.1);
        for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
          const key = [name(from), name(to)].join(' ');
          edges.set(key, (edges.get(key) ?? 0) + 1);
        }
        volume += (a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x)) / 6;
      }
    }
    expect(edges.size).toBeGreaterThan(300);
    // Every side of a triangle is another's, run the other way: no gap and nothing twice.
    for (const [key, count] of edges) {
      expect(count).toBe(1);
      expect(edges.has(key.split(' ').reverse().join(' '))).toBe(true);
    }
    // Facing the open side makes the volume around the middle negative.
    expect(-volume / ((4 / 3) * Math.PI * RADIUS ** 3)).toBeCloseTo(1, 1);
  });

  test('are not guessed where a brick is missing, and not drawn where the ground is', () => {
    const id = {level: 0, i: 0, j: 0, k: 0};
    const alone = brickGeometry(id, size, (di, dj, dk) => (di + dj + dk === 0 ? ball(id) : undefined), () => true);
    const whole = brickGeometry(id, size, (di, dj, dk) => ball(brickOffset(id, di, dj, dk)), () => true);
    expect(alone.indices.length).toBeGreaterThan(0);
    expect(alone.indices.length).toBeLessThan(whole.indices.length);
    expect(brickGeometry(id, size, () => ball(id), () => false).indices.length).toBe(0);
  });
});

describe('the slice, streamed from a service', () => {
  let service: Service;
  let client: ProductClient;
  let stream: FixedLevelStream;
  let view: SliceView;
  let tookMs = 0;

  const drawAll = (): void => {
    while (!view.update(stream, 1_000).complete);
  };
  const newWorld = (): string => service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id).worldId;

  beforeAll(async () => {
    service = startService({host: '127.0.0.1', port: 0, workers: 4, maxQueue: 256, planetData: PLANET_DATA});
    client = new ProductClient({baseUrl: service.url, worldId: newWorld(), maxCachedProducts: 4_096, maxCachedBytes: 2 ** 28});
    await client.connect();
    const started = performance.now();
    stream = new FixedLevelStream({client, parameters: DEV_PARAMETERS, level: 17}, CAVES);
    view = new SliceView({x: 6_371_000, y: 0, z: 0}, DEV_PARAMETERS);
    while (!stream.settled) await Bun.sleep(10);
    tookMs = performance.now() - started;
    drawAll();
  }, 60_000);
  afterAll(async () => {
    stream.close();
    await service.stop();
  });

  test('comes whole, from nothing, within seconds', () => {
    expect(stream.status.failed).toBe(0);
    expect(stream.status.patches.loaded).toBe(stream.plan.patches.size);
    expect(stream.status.bricks.loaded).toBeGreaterThan(50);
    expect(view.patches.size).toBe(stream.plan.patches.size);
    expect(tookMs).toBeLessThan(30_000);
  });

  test('lies in its cells, joins across every level and cut-off, and shows both cavities', () => {
    expect(checkPlaces(stream, view)).toContain('inside their own cells');
    expect(checkCutOffs(stream)).toContain('levels 5 and 6 meet');
    expect(checkCutOffs(stream)).toContain('levels 7 and 8 meet');
    expect(checkJoins(stream, view)).toContain('are closed');
    expect(checkWalls(stream, view)).toContain('closed below the ground');
  });

  test('draws the bricks the core has', () => {
    const {id, product} = stream.loadedBricks.find(({product: {density}}) => density!.includes(0))!;
    expect(product).toEqual(requestBrick(id, ['material', 'density', 'fluid'], volumeContext()));
  });

  test('moving keeps what is still wanted and drops the rest', async () => {
    const before = client.stats().generationCalls;
    const kept = new Map(view.patches);
    stream.moveTo(place(0.8625, 45.00055));
    while (!stream.settled) await Bun.sleep(10);
    drawAll();
    expect([...view.patches.keys()].sort()).toEqual([...stream.plan.patches.keys()].sort());
    expect(checkJoins(stream, view)).toContain('are closed');
    const same = [...view.patches].filter(([name, drawn]) => kept.get(name) === drawn).length;
    expect(same).toBeGreaterThan(100);
    expect(client.stats().generationCalls - before).toBeLessThan(kept.size);
    stream.moveTo(CAVES);
    while (!stream.settled) await Bun.sleep(10);
    drawAll();
  }, 30_000);

  test('a dig goes through the edit queue and is drawn from its answer', async () => {
    const report = await checkViewerDig({
      baseUrl: service.url,
      worldId: newWorld(),
      userId: DEVELOPMENT_CALLER.user.id,
      place: CAVES,
      storage: new MemoryEditStorage(),
      tabs: new MemoryTabs(),
    });
    expect(report).toContain('4 digs through the edit queue');
    expect(report).toContain('0 products had to be fetched');
  }, 60_000);
});
