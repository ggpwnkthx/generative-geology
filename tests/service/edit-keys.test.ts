// A dig gives new keys to the products that read a brick, patch or fluid level it changed, their halo
// included, to all of those and to no others.
//
// What a dig changed is worked out here from the products themselves: everything near is generated
// before and after it by the core, and compared. The keys come from the index of a running service,
// as a client is sent it. The rules by which the service gets there are in revisions.test.ts.
import {afterAll, describe, expect, test} from 'bun:test';
import {
  BRICK_CHANNELS,
  NO_EDITS,
  brickIdToString,
  cavityBricks,
  cellAt,
  cellNeighbors,
  digBricks,
  patchIdToString,
  requestBrick,
  requestPatch,
  type BrickId,
  type DigOperation,
  type PatchId,
  type VolumeEdits,
} from '@planet/core';
import {formatRevision, HEADERS, identityText, refOf, type EditedProductIndex, type ProductIdentity} from '@planet/protocol';
import {startService} from '@planet/service';
import {at, dig, tunnelDigs, volumeContext} from '../fixtures/slice/digging.ts';
import {deepBrick, deepDig, OPENING, PLANET_DATA} from './digging.ts';
import {Player} from './player.ts';

const service = startService({host: '127.0.0.1', port: 0, workers: 3, maxQueue: 256, planetData: PLANET_DATA});
afterAll(() => service.stop());

const context = volumeContext();
const {parameters} = context.planet;

/** The revision of every edited product, by its name. */
const revisions = (index: EditedProductIndex): Map<string, string> =>
  new Map(index.products.map(({identity, revision}) => [identityText(identity), formatRevision(revision)]));
const brickName = (id: BrickId): string => identityText({type: 'brick', id});
const patchName = (id: PatchId): string => identityText({type: 'patch', id});

/** Every brick no more than `reach` from one of some, each once. */
function around(ids: Iterable<BrickId>, reach: number): Map<string, BrickId> {
  const steps = Array.from({length: 2 * reach + 1}, (_, s) => s - reach);
  const found = new Map<string, BrickId>();
  for (const {level, i, j, k} of ids) {
    for (const di of steps) for (const dj of steps) for (const dk of steps) {
      const id = {level, i: i + di, j: j + dj, k: k + dk};
      found.set(brickIdToString(id), id);
    }
  }
  return found;
}

/** Those of some products that the core makes otherwise after a dig than before it. */
function different<T>(ids: Iterable<T>, make: (id: T, edits: VolumeEdits) => unknown, before: VolumeEdits, after: VolumeEdits): T[] {
  return [...ids].filter(id => !Bun.deepEquals(make(id, before), make(id, after)));
}
const makeBrick = (id: BrickId, edits: VolumeEdits): unknown => requestBrick(id, BRICK_CHANNELS, {...context, edits});
/** Without the heights, which no dig moves: tests/terrain/digging.test.ts. */
const makePatch = (id: PatchId, edits: VolumeEdits): unknown => requestPatch(id, ['material'], {...context, edits});

/**
 * Digs once more in a player's world, and compares the keys that changed with the products that did.
 *
 * `places` are bricks that may have changed, besides those next to the dig: a new key anywhere else is
 * one too many. A brick counts as changed when the core makes it otherwise, or when the dig reached it,
 * which follows from the dig alone: it may have held only air. A brick product reads the bricks next to
 * it, a patch what lies at its own samples.
 */
async function expectExactKeys(
  player: Player,
  operation: DigOperation,
  before: VolumeEdits = NO_EDITS,
  after: VolumeEdits = dig(context, [operation], before).edits,
  places: readonly BrickId[] = [],
) {
  const old = revisions(await player.index());
  const {worldRevision, indexChanges} = await player.dig(operation);
  const now = revisions(await player.index());

  const rekeyed = new Set([...now].filter(([name, revision]) => old.get(name) !== revision).map(([name]) => name));
  for (const name of rekeyed) expect([name, now.get(name)!]).toEqual([name, formatRevision(worldRevision)]);
  // The answer to the dig says the same as the index.
  expect(new Set(indexChanges.flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : [])))).toEqual(rekeyed);
  // Nothing loses the key it has.
  for (const name of old.keys()) expect(now.has(name)).toBe(true);

  const taken = digBricks(operation, parameters);
  const changed = around([...different(new Map([...around(places, 0), ...around(taken, 1)]).values(), makeBrick, before, after), ...taken], 0);
  const readers = [...around(changed.values(), 1).values()].map(brickName);

  // At every level the patch over the dig and those around it, but the coarse ones, which are
  // hundreds of kilometres away and would take every sub-basin on the way.
  const patches = new Map<string, PatchId>();
  for (let level = 0; level <= parameters.finestPatchLevel; level++) {
    const cell = cellAt(operation.centre, level);
    patches.set(patchIdToString(cell), cell);
    if (level < 11) continue;
    for (const beside of cellNeighbors(cell)) if (beside.kind === 'cell') patches.set(patchIdToString(beside.id), beside.id);
  }
  const opened = different(patches.values(), makePatch, before, after).map(patchName);

  expect([...rekeyed].sort()).toEqual([...readers, ...opened].sort());
  return {changed, taken, opened, old, now, rekeyed};
}

describe('the keys that a dig changes', () => {
  const far = {type: 'brick', id: deepBrick()} as const satisfies ProductIdentity;

  test('are those of the products that read a changed brick or fluid level, where a shaft lets water in', async () => {
    const player = await Player.join(service.url);
    // An earlier dig on the other side of the planet, whose products must keep their keys.
    let [before, after] = [NO_EDITS, dig(context, [deepDig()]).edits];
    await player.dig(deepDig());
    // The shaft, up to the dig that opens the flooded cavity.
    let joining = deepDig();
    for (const operation of tunnelDigs('Joining shaft')) {
      before = after;
      after = dig(context, [operation], before).edits;
      joining = operation;
      if (after.bodies.length > 0) break;
      await player.dig(operation);
    }
    expect(after.bodies).toHaveLength(1);

    const farRef = refOf(far, BRICK_CHANNELS);
    const farRevision = (await player.index()).products.find(({identity}) => identityText(identity) === identityText(far))!.revision;
    expect((await player.fetch(farRef, farRevision)).status).toBe(200);

    const cavities = cavityBricks({centre: at(0.8602, 45.0013, 0), radiusMeters: 250, lowMeters: 150, highMeters: 260}, context.planet);
    const {changed, taken, opened, old, now, rekeyed} = await expectExactKeys(player, joining, before, after, cavities);

    // The water level changed bricks the dig never reached, and their neighbours have new keys as well.
    const reached = around(taken, 0);
    const byWater = [...changed].filter(([name]) => !reached.has(name)).map(([, id]) => id);
    expect(byWater.length).toBeGreaterThan(0);
    expect(rekeyed.size).toBeGreaterThan(changed.size);
    // All of it is under ground.
    expect(opened).toEqual([]);

    // A product elsewhere keeps its key, and the service still answers to it, from its cache.
    expect(rekeyed.has(identityText(far))).toBe(false);
    expect(now.get(identityText(far))).toBe(old.get(identityText(far))!);
    const again = await player.fetch(farRef, farRevision);
    expect([again.status, again.headers.get(HEADERS.productSource)]).toEqual([200, 'service-cache']);
    // One that changed does not answer to its old key any more.
    const stale = await player.fetch(refOf({type: 'brick', id: byWater[0]!}, BRICK_CHANNELS), null);
    expect(stale.status).toBe(409);
  }, 60_000);

  test('are those of the patches that show the opening too, where a tunnel breaks the ground', async () => {
    const player = await Player.join(service.url);
    const [portal] = tunnelDigs('Edge tunnel') as [DigOperation];
    const {opened} = await expectExactKeys(player, portal);
    expect(opened.length).toBeGreaterThan(0);
  }, 60_000);

  test('are those of the bricks the sea fills and the patches it covers, where a dig opens the seabed', async () => {
    const player = await Player.join(service.url);
    const {opened, changed} = await expectExactKeys(player, OPENING);
    expect(opened.length).toBeGreaterThan(3);
    // Which bricks a dig takes follows from the dig alone. One of these lies in the water above the
    // seabed and has nothing to lose; it counts as dug all the same.
    expect(changed.size).toBe(2);
  }, 60_000);
});
