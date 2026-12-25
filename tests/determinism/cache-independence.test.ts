// A patch has the same hash whatever the caches hold, whatever was asked before it, and however many
// workers make it: BUILD_PLAN.md, "Cache keys" — nothing outside the key may change its bytes.
import {afterEach, describe, expect, test} from 'bun:test';
import {
  BRICK_CHANNELS,
  DEV_SEED,
  PATCH_CHANNELS,
  brickAt,
  cellAt,
  cellNeighbor,
  hashProduct,
  requestBrick,
  requestFeatures,
  requestPatch,
  surfaceContext,
  type EdgeDirection,
  type PatchId,
  type RefinementStore,
} from '@planet/core';
import {formatProductKey, HEADERS, planetKey, refText, type ProductRef} from '@planet/protocol';
import {DEVELOPMENT_CALLER, startService, type Service} from '@planet/service';
import {at, volumeContext} from '../fixtures/slice/digging.ts';
import {openSlice} from '../fixtures/slice/index.ts';
import {place} from '../fixtures/slice/places.ts';
import {randomSequence, shuffled} from '../partition/helpers.ts';
import {PLANET_DATA} from '../service/digging.ts';

const warm = volumeContext();
const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = warm.planet.parameters;

/** Both sides of each cut-off at the gorge, and finer patches there, at the domains' join and at the shore. */
const PATCHES: readonly PatchId[] = [
  ...[...new Set([domainCutOffLevel - 1, domainCutOffLevel, subBasinCutOffLevel - 1, subBasinCutOffLevel])].map(level =>
    cellAt(place(0.86, 45.001), level),
  ),
  cellAt(place(0.86, 44.999), 12),
  cellAt(place(1.8, 45), 12),
  cellAt(place(-0.45, 45.02), 13),
  cellAt(place(0.86, 45.001), finestPatchLevel),
];
const nameOf = (id: PatchId): string => JSON.stringify(id);
const hash = (id: PatchId, context = surfaceContext(openSlice(), new Map())): string => hashProduct(requestPatch(id, PATCH_CHANNELS, context));

/** Every patch, made one after another with one store. */
const expected = new Map(PATCHES.map(id => [nameOf(id), hash(id, warm)]));

describe('a patch', () => {
  test('hashes the same with empty caches as after everything around it is refined', () => {
    for (const id of [PATCHES[4]!, PATCHES[5]!, PATCHES[7]!]) {
      // Nothing is there: what it needs is refined for it.
      const empty = hash(id);
      // The patches around it, those over them and those within it, and with them every
      // refinement that any of those reads. Then the patch itself.
      const store = new Map(warm.store);
      const full = surfaceContext(openSlice(), store);
      const around = (['e', 'n', 'w', 's'] as const satisfies readonly EdgeDirection[]).flatMap(edge => {
        const next = cellNeighbor(id, edge);
        return next.kind === 'cell' ? [next.id] : [];
      });
      const over = {...id, level: id.level - 1, x: Math.floor(id.x / 2), y: Math.floor(id.y / 2)};
      const within = id.level === finestPatchLevel ? [] : [0, 1].map(k => ({...id, level: id.level + 1, x: 2 * id.x + k, y: 2 * id.y + k}));
      for (const other of [...around, over, ...within]) requestPatch(other, PATCH_CHANNELS, full);
      const refined = store.size;
      expect([nameOf(id), hash(id, full)]).toEqual([nameOf(id), empty]);
      expect(expected.get(nameOf(id))!).toBe(empty);
      // It found everything it reads.
      expect(store.size).toBe(refined);
    }
  }, 60_000);

  test('hashes the same in any order, with a store that forgets at random', () => {
    const random = randomSequence(51);
    for (let round = 0; round < 2; round++) {
      const kept = new Map(warm.store);
      const forgetful: RefinementStore = {
        get: id => (random() < 0.15 ? undefined : kept.get(id)),
        set: (id, value) => kept.set(id, value),
      };
      const context = surfaceContext(openSlice(), forgetful);
      for (const id of shuffled(PATCHES, random)) expect([nameOf(id), hash(id, context)]).toEqual([nameOf(id), expected.get(nameOf(id))!]);
    }
  }, 60_000);
});

describe('the service', () => {
  const running: Service[] = [];
  afterEach(async () => {
    await Promise.all(running.splice(0).map(service => service.stop()));
  });

  /** The patches, and the bricks and features at the caves, with what the core makes of each here. */
  const products: readonly (readonly [ProductRef, string])[] = [
    ...PATCHES.map(id => [{type: 'patch', id, channels: PATCH_CHANNELS}, expected.get(nameOf(id))!] as const),
    ...[at(0.86, 45.00045, 231), at(0.8602248, 45.0017988, 196.5)].map(point => {
      const id = brickAt(point, warm.planet.parameters);
      return [{type: 'brick', id, channels: BRICK_CHANNELS}, hashProduct(requestBrick(id, BRICK_CHANNELS, warm))] as const;
    }),
    ...[place(0.8602, 45.0017)].map(point => {
      const id = cellAt(point, 12);
      return [{type: 'features', id, channels: ['features']}, hashProduct(requestFeatures(id, warm.planet))] as const;
    }),
  ];

  // Everything at once, so that the workers take the jobs as they get to them. The last has room for
  // three sub-basins only, so it forgets refinements and makes them again in the middle of it.
  test.each([
    [1, 71, undefined],
    [2, 72, undefined],
    [5, 73, 20_000_000],
  ])('gives the same hashes with %d workers, asked for in the order of shuffle %d', async (workers, seed, refinementBytes) => {
    const service = startService(
      {host: '127.0.0.1', port: 0, workers, maxQueue: 256, planetData: PLANET_DATA},
      refinementBytes === undefined ? {} : {refinementBytes},
    );
    running.push(service);
    const {worldId, planetId} = service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id);
    const random = randomSequence(seed);
    for (const source of ['generated', 'service-cache', 'generated']) {
      const answers = await Promise.all(
        shuffled(products, random).map(async ([ref, want]) => {
          const response = await fetch(`${service.url}/products?key=${encodeURIComponent(formatProductKey(planetKey(planetId, ref)))}`, {
            headers: {[HEADERS.worldId]: worldId},
          });
          expect(response.status).toBe(200);
          const got = new Bun.CryptoHasher('sha256').update(await response.arrayBuffer()).digest('hex');
          return {name: refText(ref), got, want, from: response.headers.get(HEADERS.productSource)};
        }),
      );
      for (const {name, got, want, from} of answers) expect([name, got, from]).toEqual([name, want, source]);
      if (source === 'service-cache') service.products.clearCaches();
    }
    if (refinementBytes !== undefined) expect(service.products.refinements.bytes).toBeLessThanOrEqual(refinementBytes);
  }, 60_000);
});
