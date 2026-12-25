// Digging: which bricks an operation changes, tunnels across the cube edge, and where water settles.
import {describe, expect, test} from 'bun:test';
import {
  BRICK_CHANNELS,
  BRICK_LEVEL,
  EditRefusedError,
  NO_EDITS,
  VOLUME_CHANNELS,
  applyEdit,
  brickAt,
  brickMeters,
  brickIdToString,
  cavityBricks,
  cellAt,
  cellNeighbor,
  digBricks,
  editsForBricks,
  openPlanet,
  patchIdToString,
  readSnapshot,
  requestBrick,
  requestPatch,
  riverInfluence,
  sampleSurfaceBatch,
  sampleVolumeBatch,
  scaleVector,
  surfaceContext,
  waterTable,
  type BrickId,
  type DigOperation,
  type Vec3,
  type VolumeContext,
  type VolumeEdits,
} from '@planet/core';
import {alongPath, at, dig, digsAlong, names, tunnelDigs, tunnelPath, volumeContext} from '../fixtures/slice/digging.ts';
import {SLICE_DATA, SLICE_DESCRIPTOR, SLICE_DRAINAGE} from '../fixtures/slice/index.ts';
import {line, place} from '../fixtures/slice/places.ts';
import {RADIUS, randomSequence} from '../partition/helpers.ts';

const context = volumeContext();
const {planet} = context;
const {parameters} = planet;
const meters = brickMeters(parameters);
const CAVITIES = {radiusMeters: 250, centre: at(0.8602, 45.0013, 0), lowMeters: 150, highMeters: 260};

const sphere = (centre: Vec3, radiusMeters: number): DigOperation => ({kind: 'dig', centre, radiusMeters});
/** The context with other edits. */
const withEdits = (edits: VolumeEdits, using: VolumeContext = context): VolumeContext => ({...using, edits});

/** The bricks of a list whose product differs between two states. */
function changedBricks(ids: readonly BrickId[], before: VolumeEdits, after: VolumeEdits, using = context): string[] {
  return names(
    ids.filter(id => {
      const [a, b] = [before, after].map(edits => requestBrick(id, BRICK_CHANNELS, withEdits(edits, using)));
      return !Bun.deepEquals(a, b);
    }),
  );
}

/** Every brick within `reach` bricks of a position. */
function bricksAround(point: Vec3, reach: number): BrickId[] {
  const {i, j, k} = brickAt(point, parameters);
  const steps = Array.from({length: 2 * reach + 1}, (_, s) => s - reach);
  return steps.flatMap(a => steps.flatMap(b => steps.map(c => ({level: BRICK_LEVEL, i: i + a, j: j + b, k: k + c}))));
}

describe('the bricks a dig changes', () => {
  test('are named from the operation alone, and are exactly those whose voxels change in rock', () => {
    const random = randomSequence(71);
    const deep = at(0.9, 45.1, 60);
    const {i, j, k} = brickAt(deep, parameters);
    const corner = {x: i * meters, y: j * meters, z: k * meters};
    const near = bricksAround(deep, 2);
    const counts = new Set<number>();
    const digs = Array.from({length: 24}, () => {
      const offset = (): number => (random() - 0.5) * meters;
      return sphere({x: corner.x + offset(), y: corner.y + offset(), z: corner.z + offset()}, 1 + random() * 5);
    });
    // Touching a face, an edge and a corner by the last voxel, and just not.
    for (const gap of [1.74, 1.76, 3.24, 3.26]) digs.push(sphere({x: corner.x + gap, y: corner.y + 8, z: corner.z + 8}, 2.5));
    digs.push(sphere(corner, 15), sphere({x: corner.x + 8, y: corner.y + 8, z: corner.z + 8}, 6.7));
    for (const operation of digs) {
      const bricks = digBricks(operation, parameters);
      counts.add(bricks.length);
      expect(changedBricks(near, NO_EDITS, {digs: [operation], bodies: []})).toEqual(names(bricks));
      expect(applyEdit(operation, context).bricks).toEqual(bricks);
    }
    for (const count of [1, 2, 4, 8]) expect(counts).toContain(count);
  }, 60_000);

  test('are never more than one operation may change', () => {
    const {maxEditReachBricks} = parameters;
    expect(maxEditReachBricks).toBe(8);
    const {i, j, k} = brickAt(at(0.9, 45.1, 60), parameters);
    const [corner, middle] = [0, 0.5].map(o => ({x: (i + o) * meters, y: (j + o) * meters, z: (k + o) * meters})) as [Vec3, Vec3];
    // A 32 m cube holds a sphere of 15 m with its band, if it lies in the middle.
    expect(digBricks(sphere(corner, 15), parameters)).toHaveLength(8);
    for (const operation of [sphere(corner, 15.5), sphere(middle, 11), sphere(corner, 40), sphere(corner, 1e12)]) {
      expect(() => digBricks(operation, parameters)).toThrow(/at most 8 bricks/);
      expect(() => applyEdit(operation, context)).toThrow(EditRefusedError);
    }
  });

  test('are refused for a dig that is no dig', () => {
    const centre = at(0.9, 45.1, 60);
    for (const [operation, message] of [
      [sphere({...centre, x: Number.NaN}, 2), /finite/],
      [sphere(centre, Infinity), /finite/],
      [sphere(centre, 0.99), /at least 1 m/],
      [sphere(centre, -3), /at least 1 m/],
      [sphere({x: 1e9, y: 0, z: 0}, 2), /inside the brick lattice/],
    ] as const) {
      expect(() => digBricks(operation, parameters)).toThrow(message);
      expect(() => digBricks(operation, parameters)).toThrow(EditRefusedError);
    }
  });

  test('need no more of the edits than reach them', () => {
    const {edits} = dig(context, [...tunnelDigs('Edge tunnel'), ...tunnelDigs('Joining shaft')]);
    const id = brickAt(tunnelPath('Joining shaft')[2]!, parameters);
    const few = editsForBricks(edits, [id], parameters);
    expect(few.digs.length).toBeGreaterThan(0);
    expect(few.digs.length).toBeLessThan(edits.digs.length / 2);
    expect(Bun.deepEquals(requestBrick(id, BRICK_CHANNELS, withEdits(few)), requestBrick(id, BRICK_CHANNELS, withEdits(edits)))).toBe(true);
  }, 30_000);
});

describe('the tunnel across the cube edge', () => {
  const digs = tunnelDigs('Edge tunnel');
  const {edits, results} = dig(context, digs);
  const axis = alongPath(tunnelPath('Edge tunnel'), 0.25);

  test('is open all along, in the volume and in the bricks, on both faces', () => {
    const under = axis.slice(20);
    expect(new Set(under.map(point => cellAt(point, 0).face))).toEqual(new Set([0, 1]));
    const {density, cavity, fluid} = sampleVolumeBatch(under, VOLUME_CHANNELS, withEdits(edits));
    expect(density!.every(d => d === 0)).toBe(true);
    expect(cavity!.every(c => c === 1)).toBe(true);
    expect(fluid!.every(f => f === 0)).toBe(true);
    const bricks = new Map<string, ReturnType<typeof requestBrick>>();
    for (const point of under) {
      const id = brickAt(point, parameters);
      const name = brickIdToString(id);
      if (!bricks.has(name)) bricks.set(name, requestBrick(id, BRICK_CHANNELS, withEdits(edits)));
      const voxel = ([['x', id.i], ['y', id.j], ['z', id.k]] as const).map(([c, brick]) =>
        Math.floor(point[c] / parameters.voxelMeters) - brick * parameters.brickVoxels,
      );
      expect(bricks.get(name)!.density![(voxel[2]! * 32 + voxel[1]!) * 32 + voxel[0]!]).toBeLessThan(0.5);
    }
    // Every brick it passes was reported by one of the digs.
    const reported = new Set(results.flatMap(result => names(result.bricks)));
    for (const name of bricks.keys()) expect(reported.has(name)).toBe(true);
  });

  test('has rock over it at the edge, and opens the ground at its portal', () => {
    const lid = sampleSurfaceBatch([place(0.86, 45)], ['height', 'material'], withEdits(edits));
    expect(lid.material![0]).not.toBe(0);
    const over = line([0.86, 44.9991], [0.86, 45.0002], 1200);
    const {height, material} = sampleSurfaceBatch(over, ['height', 'material'], withEdits(edits));
    const open = [...material!].flatMap((code, i) => (code === 0 ? [i] : []));
    expect(open.length).toBeGreaterThan(5);
    const below = over.map((d, i) => scaleVector(d, RADIUS + height![i]! - 1e-6));
    expect([...sampleVolumeBatch(below, ['cavity'], withEdits(edits)).cavity!].map(Boolean)).toEqual([...material!].map(code => code === 0));
    // Without the edits the ground is whole, and just as high.
    const before = sampleSurfaceBatch(over, ['height', 'material'], context);
    expect(before.height).toEqual(height);
    expect(before.material!.every(code => code !== 0)).toBe(true);
  });

  test('changes the patches it says it changes, at every level, and no neighbour of them', () => {
    const portal = digs[0]!;
    const {patches} = applyEdit(portal, context);
    const said = new Set(patches.map(patchIdToString));
    const after = withEdits({digs: [portal], bodies: []});
    let changed = 0;
    for (let level = 0; level <= parameters.finestPatchLevel; level++) {
      const cell = cellAt(portal.centre, level);
      const around = (['e', 'n', 'w', 's'] as const).map(edge => cellNeighbor(cell, edge));
      for (const id of [cell, ...around.flatMap(next => (next.kind === 'cell' ? [next.id] : []))]) {
        if (level < 11 && id !== cell) continue; // the neighbours of coarse cells are kilometres away
        const same = Bun.deepEquals(requestPatch(id, ['material'], context), requestPatch(id, ['material'], after));
        if (!same) changed++;
        expect([patchIdToString(id), !same]).toEqual([patchIdToString(id), said.has(patchIdToString(id))]);
      }
    }
    expect(changed).toBeGreaterThan(0);
  }, 60_000);
});

test('a trench across the cube edge is one opening in the patches of both faces and in the bricks', () => {
  // Along the ground, so that it is open to the sky on either side of the edge.
  const path = line([0.86, 44.99995], [0.86, 45.00005], 10);
  const heights = sampleSurfaceBatch(path, ['height'], context).height!;
  const digs = digsAlong(path.map((d, i) => scaleVector(d, RADIUS + heights[i]!)), 2);
  const {edits, results} = dig(context, digs);
  const level = parameters.finestPatchLevel;
  const west = cellAt(place(0.86, 44.9999999), level);
  const next = cellNeighbor(west, 'e');
  if (next.kind !== 'cell') throw new Error('an edge neighbour always exists');
  expect([west.face, next.id.face]).toEqual([0, 1]);
  const said = new Set(results.flatMap(({patches}) => patches.map(patchIdToString)));
  const quads = parameters.patchQuads;
  const [left, right] = [west, next.id].map(id => {
    expect(said.has(patchIdToString(id))).toBe(true);
    return requestPatch(id, ['material'], withEdits(edits)).material!;
  });
  const shared = Array.from({length: quads + 1}, (_, row) => left![row * (quads + 1) + quads]);
  expect(shared).toContain(0);
  expect(Array.from({length: quads + 1}, (_, row) => right![row * (quads + 1)])).toEqual(shared);
  // The bricks are open under the whole line, edge included.
  const under = line([0.86, 44.99996], [0.86, 45.00004], 60).map((d, i, all) => {
    const t = i / (all.length - 1);
    return scaleVector(d, RADIUS + heights[1]! + (heights[9]! - heights[1]!) * t - 0.5);
  });
  expect(sampleVolumeBatch(under, ['density'], withEdits(edits)).density!.every(d => d < 0.5)).toBe(true);
}, 30_000);

describe('the shaft from the drained cave to the flooded cavity', () => {
  const digs = tunnelDigs('Joining shaft');
  const {edits, results} = dig(context, digs);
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
    const {fluid, cavity: open} = sampleVolumeBatch(inShaft, ['fluid', 'cavity'], withEdits(edits));
    expect(open!.every(c => c === 1)).toBe(true);
    const wet = inShaft.map(({x, y, z}) => Math.hypot(x, y, z) - RADIUS <= levelMeters);
    expect([...fluid!].map(Boolean)).toEqual(wet);
    expect(new Set(wet).size).toBe(2);
    const hearts = [at(0.8602698, 45.001529, 232), at(0.8602248, 45.0017988, 196.5)];
    expect([...sampleVolumeBatch(hearts, ['fluid'], withEdits(edits)).fluid!]).toEqual([0, 1]);
  });

  test('reports exactly the bricks that change, also those only the water reaches', () => {
    const ids = cavityBricks(CAVITIES, planet);
    const all = new Map(ids.map(id => [brickIdToString(id), id]));
    for (const {centre} of digs) for (const id of bricksAround(centre, 1)) all.set(brickIdToString(id), id);
    for (const i of [joins, joins + 1, digs.length - 1]) {
      const before = dig(context, digs.slice(0, i)).edits;
      const after = dig(context, digs.slice(i, i + 1), before).edits;
      const {bricks, fluidBricks} = results[i]!;
      const really = changedBricks([...all.values()], before, after);
      const said = new Set([...names(bricks), ...names(fluidBricks)]);
      for (const name of really) expect(said.has(name)).toBe(true);
      // Fluid bricks all really change; a dug one may have been open air already.
      for (const name of names(fluidBricks)) expect(really).toContain(name);
    }
  }, 60_000);

  test('gives the same body dug from below', () => {
    const upward = dig(context, [...digs].reverse()).edits;
    expect(upward.bodies).toHaveLength(1);
    const {levelMeters, networks} = upward.bodies[0]!;
    expect([levelMeters, networks]).toEqual([edits.bodies[0]!.levelMeters, [cave, cavity]]);
  }, 30_000);
});

describe('a cavity above the water table', () => {
  // The flooded cavity, lifted to 208.5 m to 220.5 m: it is cut off from the river at 207 m.
  const data = structuredClone(SLICE_DATA.snapshot) as unknown as {
    deposits: {name: string; shape: {nodes: {elevationMeters: number}[]}}[];
  };
  for (const node of data.deposits.find(({name}) => name === 'Flooded cavity')!.shape.nodes) node.elevationMeters += 18;
  const raised: VolumeContext = {
    ...surfaceContext(openPlanet(SLICE_DESCRIPTOR, readSnapshot(data), SLICE_DRAINAGE), new Map()),
    naturalBricks: new Map(),
  };
  const heart = at(0.8602248, 45.0017988, 214.5);
  /** Volume of water in the bricks around the cavity, in cubic metres. */
  const water = (edits: VolumeEdits): number => {
    let voxels = 0;
    const {deposits} = raised.planet;
    const lifted = {...raised.planet, deposits: deposits.filter(({deposit}) => deposit.name === 'Flooded cavity')};
    const ids = new Map(cavityBricks(CAVITIES, lifted).map(id => [brickIdToString(id), id]));
    for (const {centre} of edits.digs) for (const id of bricksAround(centre, 1)) ids.set(brickIdToString(id), id);
    for (const id of ids.values()) for (const code of requestBrick(id, ['fluid'], withEdits(edits, raised)).fluid!) voxels += code;
    return voxels * parameters.voxelMeters ** 3;
  };
  // Into the roof, where a dig takes no more than it opens.
  const roof = at(0.8602248, 45.0017988, 221.5);
  const opened = dig(raised, [sphere(roof, 3)]).edits;
  const natural = water(NO_EDITS);

  test('keeps its volume when dug into, at one lower level', () => {
    const [body] = opened.bodies;
    expect(body!.volumeM3).not.toBeNull();
    expect(natural).toBeGreaterThan(1000);
    expect(body!.volumeM3!).toBeCloseTo(natural, 6);
    // The top layer of voxels is wet or dry as a whole; it holds a thirty-second of a voxel's height.
    expect(Math.abs(water(opened) - natural)).toBeLessThan(0.02 * natural);
    expect(body!.levelMeters).toBeGreaterThan(207);
    expect(body!.levelMeters).toBeLessThan(220.5);
  }, 30_000);

  test('drains to the water table when a shaft from it goes down there', () => {
    const down = digsAlong([heart, at(0.8602248, 45.0017988, 205)], 2);
    const {edits, results} = dig(raised, down, opened);
    const [body] = edits.bodies;
    expect(edits.bodies).toHaveLength(1);
    expect(body!.volumeM3).toBeNull();
    expect(body!.levelMeters).toBeCloseTo(206.876, 1);
    expect(results.flatMap(({fluidLevels}) => fluidLevels).length).toBeGreaterThan(0);
    expect(water(edits)).toBeLessThan(0.05 * natural);
    expect([...sampleVolumeBatch([heart], ['fluid', 'cavity'], withEdits(edits, raised)).fluid!]).toEqual([0]);
  }, 30_000);

  test('spills to the level of an opening in the ground', () => {
    // From the gorge's wall in to the cavity, level, at 213 m; the last digs open the cavity.
    const drain = digsAlong([at(0.8602248, 44.9985, 213), at(0.8602248, 45.0017988, 213)], 3);
    const {edits} = dig(raised, drain);
    expect(edits.bodies).toHaveLength(1);
    const {levelMeters, volumeM3} = edits.bodies[0]!;
    expect(volumeM3!).toBeLessThan(natural);
    // The tunnel's floor is 210 m at its mouth.
    expect(levelMeters).toBeLessThan(210.5);
    expect(levelMeters).toBeGreaterThan(208);
    expect(Math.abs(water(edits) - volumeM3!)).toBeLessThan(0.1 * natural);
  }, 60_000);
});

test('digging into the bed of the river fills the hole from the river', () => {
  const bed = sampleSurfaceBatch([place(0.86, 44.9961)], ['height'], context).height![0]!;
  const {edits, results} = dig(context, [sphere(at(0.86, 44.9961, bed - 1), 3)]);
  expect(edits.bodies).toHaveLength(1);
  expect(edits.bodies[0]!.networks).toEqual([]);
  expect(results[0]!.fluidBricks.length).toBeGreaterThan(0);
  const hole = at(0.86, 44.9961, bed - 2);
  expect(sampleVolumeBatch([hole], ['fluid', 'cavity'], withEdits(edits))).toMatchObject({fluid: Uint8Array.of(1), cavity: Uint8Array.of(1)});
});

test('an edit that would join more space than the bound is refused', () => {
  const {i, j, k} = brickAt(at(0.9, 45.1, 60), parameters);
  const wide = sphere({x: i * meters, y: j * meters, z: k * meters}, 15);
  // Each counts 61 cubed voxels: 147 fit in 2^25, 148 do not.
  const digs = (count: number): VolumeEdits => ({digs: Array.from({length: count}, () => wide), bodies: []});
  expect(applyEdit(wide, withEdits(digs(146))).body).toBeNull();
  expect(() => applyEdit(wide, withEdits(digs(147)))).toThrow(/more open space/);
}, 30_000);
