// The read sets, the revisions they produce and the index built from them.
//
// These are the rules the acceptance items rest on — a product's revision is the newest edit among
// the edited bricks and fluid bodies it reads, including its halo, and a dig gives new keys only
// to the products that read what it changed — tested directly against the store, without HTTP.
import {describe, expect, test} from 'bun:test';
import {
  applyEdit,
  brickIdToString,
  contentHash,
  DEV_PARAMETERS,
  DEV_SEED,
  digBricks,
  encodeProduct,
  MAX_BRICK_INDEX,
  NO_EDITS,
  requestBrick,
  requestPatch,
  type BrickId,
  type DigOperation,
  type PatchId,
  type VolumeEdits,
} from '@planet/core';
import {
  EDIT_SCHEMA_VERSION,
  identityText,
  INITIAL_REVISION,
  parseIdentityText,
  PROTOCOL_VERSION,
  type EditRequest,
  type ProductIdentity,
} from '@planet/protocol';
import {
  brickKey,
  brickProductsReading,
  bricksReadByBrick,
  editedState,
  editsFor,
  HALO_BRICKS,
  indexFor,
  insideArea,
  productRevision,
  productsChangedBy,
  unservableReason,
  WorldStore,
  type WorldState,
} from '@planet/service';
import {volumeContext} from '../fixtures/slice/digging.ts';
import {applyHere, deepBrick, deepDig, OPENED, OPENING, WIDENING} from './digging.ts';

const START: EditRequest['predecessor'] = {kind: 'revision', revision: INITIAL_REVISION};

/** A world, and a way to dig in it: each dig follows the one before. */
function newWorld(): {state: WorldState; digAll: (...operations: DigOperation[]) => Promise<void>} {
  const store = new WorldStore(applyHere(), 20);
  const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');
  const state = store.state(worldId);
  const digAll = async (...operations: DigOperation[]): Promise<void> => {
    for (const operation of operations) {
      const {latestEditId, revision} = state.head;
      const {outcome} = await store.submit({
        protocolVersion: PROTOCOL_VERSION,
        worldId,
        editId: `edit-${revision.sequence + 1}`,
        predecessor: latestEditId === null ? START : {kind: 'edit', editId: latestEditId},
        schemaVersion: EDIT_SCHEMA_VERSION,
        operation,
      });
      expect(outcome.status).toBe('applied');
    }
  };
  return {state, digAll};
}

const patch = (id: PatchId): ProductIdentity => ({type: 'patch', id});
const brick = (n: number, j = 0): ProductIdentity => ({type: 'brick', id: deepBrick(n, j)});
const at = (sequence: number): {epoch: number; sequence: number} => ({epoch: 0, sequence});

describe('what a product reads', () => {
  test('a brick product reads itself and its halo', () => {
    const {level, i, j, k} = deepBrick();
    const read = bricksReadByBrick({level, i, j, k});
    expect(HALO_BRICKS).toBe(1);
    expect(new Set(read.map(brickKey)).size).toBe(27);
    expect(read).toContainEqual({level, i, j, k});
    expect(read).toContainEqual({level, i: i - 1, j: j - 1, k: k - 1});
    expect(read).toContainEqual({level, i: i + 1, j: j + 1, k: k + 1});
    expect(read).not.toContainEqual({level, i: i + 2, j, k});
  });

  test('a brick at the end of the lattice reads what there is', () => {
    const corner: BrickId = {level: 0, i: MAX_BRICK_INDEX, j: MAX_BRICK_INDEX, k: MAX_BRICK_INDEX};
    expect(bricksReadByBrick(corner).length).toBe(8);
  });

  test('the products that read a brick are the inverse of what a product reads', () => {
    const changed = [deepBrick(0), deepBrick(2, 1)];
    const readers = new Set(brickProductsReading(changed).map(brickKey));
    // Around both bricks and one further, so that some of them read neither.
    for (let j = -3; j <= 5; j++) {
      for (let k = -3; k <= 4; k++) {
        for (let di = -3; di <= 3; di++) {
          const id = {...deepBrick(j, k), i: deepBrick().i + di};
          const reads = bricksReadByBrick(id).some(read => changed.some(one => brickKey(one) === brickKey(read)));
          expect([brickKey(id), readers.has(brickKey(id))]).toEqual([brickKey(id), reads]);
        }
      }
    }
  });

  test('every cell and brick of the partition can be served, down to the finest patches', () => {
    const reason = (identity: ProductIdentity): string | null => unservableReason(identity, DEV_PARAMETERS);
    for (const face of [0, 3, 5]) expect(reason(patch({face, level: 0, x: 0, y: 0}))).toBeNull();
    expect(reason(patch(OPENED))).toBeNull();
    expect(reason(patch({face: 0, level: DEV_PARAMETERS.finestPatchLevel + 1, x: 0, y: 0}))).toMatch(/finest/);
    expect(reason(patch({face: 0, level: 1, x: 2, y: 0}))).toMatch(/no such cell/);
    expect(reason(brick(5))).toBeNull();
    expect(reason({type: 'brick', id: {...deepBrick(), level: 1}})).toMatch(/no such brick/);
  });
});

describe('product revisions', () => {
  test('a product nothing has touched has no revision, and uses the planet key', () => {
    const {state} = newWorld();
    expect(productRevision(state, patch(OPENED))).toBeNull();
    expect(productRevision(state, brick(0))).toBeNull();
  });

  test('a dig gives a revision to the products that read the changed bricks, and to no others', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0));
    expect(productRevision(state, brick(0))).toEqual(at(1));
    // A brick whose halo touches a changed brick is re-keyed too.
    expect(productRevision(state, brick(1))).toEqual(at(1));
    expect(productRevision(state, brick(-1, 1))).toEqual(at(1));
    // One two bricks away reads nothing that changed, and nor does a patch above.
    expect(productRevision(state, brick(2))).toBeNull();
    expect([...state.products.values()].every(({identity}) => identity.type === 'brick')).toBe(true);
  });

  test('a dig that opens the ground gives a revision to the patches that show it, and to no others', async () => {
    const {state, digAll} = newWorld();
    await digAll(OPENING);
    // The dig is on a corner of the cell, so the cells that share the corner show it as well.
    for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]] as const) {
      expect(productRevision(state, patch({...OPENED, x: OPENED.x + dx, y: OPENED.y + dy}))).toEqual(at(1));
    }
    expect(productRevision(state, patch({...OPENED, x: OPENED.x + 1}))).toBeNull();
    // The samples of a coarse patch are too far from the ground that was dug to show it.
    expect(productRevision(state, patch({face: 0, level: 0, x: 0, y: 0}))).toBeNull();
  });

  test('a revision is the newest edit among everything the product reads', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0), deepDig(1));
    // Both digs are in the halo of either brick.
    for (const n of [0, 1]) expect(productRevision(state, brick(n))).toEqual(at(2));
    // These read one of the two.
    expect(productRevision(state, brick(-1))).toEqual(at(1));
    expect(productRevision(state, brick(2))).toEqual(at(2));
    expect(state.bricks.get(brickKey(deepBrick(0)))?.revision).toEqual(at(1));
    expect(state.bricks.get(brickKey(deepBrick(1)))?.revision).toEqual(at(2));
  });

  test('fluid that comes, goes or changes gives a revision to the products that read its bricks', () => {
    // A level can change far from the dig that did it.
    const flooded = deepBrick(10);
    const changed = productsChangedBy({bricks: [deepBrick(0)], fluidBricks: [flooded], patches: []}).map(identityText);
    expect(changed.length).toBe(2 * 27);
    expect(changed).toContain(identityText(brick(10)));
    expect(changed).toContain(identityText(brick(11)));
    expect(changed).not.toContain(identityText(brick(12)));
    expect(changed).not.toContain(identityText(brick(5)));
  });

  test('the products whose content or halo changed get a new key, and no patch whose content did not', async () => {
    // Checked against the products themselves, before and after a dig that opens the ground and
    // lets the sea in: what the index says must be what the core generates.
    const {state, digAll} = newWorld();
    const context = volumeContext();
    const hash = (identity: ProductIdentity, edits: VolumeEdits): string => {
      if (identity.type === 'brick') return contentHash(encodeProduct(requestBrick(identity.id, ['material', 'density', 'fluid'], {...context, edits})));
      if (identity.type === 'patch') return contentHash(encodeProduct(requestPatch(identity.id, ['height', 'material'], {...context, edits})));
      throw new Error('nothing edits a feature set');
    };
    await digAll(OPENING);

    // A block two bricks beyond the dug ones on every side.
    const changed = new Set<string>();
    const block: BrickId[] = [];
    const [first] = digBricks(OPENING, DEV_PARAMETERS) as [BrickId];
    for (let i = -2; i <= 3; i++) {
      for (let j = -2; j <= 2; j++) {
        for (let k = -2; k <= 2; k++) block.push({level: 0, i: first.i + i, j: first.j + j, k: first.k + k});
      }
    }
    for (const id of block) {
      if (hash({type: 'brick', id}, NO_EDITS) !== hash({type: 'brick', id}, state.edits)) changed.add(brickKey(id));
    }
    expect(changed.size).toBeGreaterThan(0);
    // Which bricks a dig takes follows from the dig alone. One of these lies in the water above the
    // seabed and has nothing to lose; it counts as dug all the same.
    const taken = new Set([...changed, ...digBricks(OPENING, DEV_PARAMETERS).map(brickKey)]);
    expect([taken.size, changed.size]).toEqual([2, 1]);
    for (const id of block) {
      const halo = bricksReadByBrick(id).some(read => taken.has(brickKey(read)));
      expect([brickIdToString(id), productRevision(state, {type: 'brick', id}) !== null]).toEqual([brickIdToString(id), halo]);
    }
    for (const level of [0, 5, 14, 15, 16, 17]) {
      const side = 2 ** level;
      const [x, y] = [Math.floor((OPENED.x * side) / 2 ** 17), Math.floor((OPENED.y * side) / 2 ** 17)];
      for (let dx = -2; dx <= 1; dx++) {
        for (let dy = -2; dy <= 1; dy++) {
          const id = {face: 0, level, x: x + dx, y: y + dy};
          if (id.x < 0 || id.y < 0 || id.x >= side || id.y >= side) continue;
          const differs = hash(patch(id), NO_EDITS) !== hash(patch(id), state.edits);
          expect([identityText(patch(id)), productRevision(state, patch(id)) !== null]).toEqual([identityText(patch(id)), differs]);
        }
      }
    }
  }, 20_000);
});

describe('the edited state a product reads', () => {
  test('digs arrive in application order, and none that the product does not read', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(1), deepDig(9), deepDig(0), OPENING, deepDig(1));
    expect(editsFor(state, brick(0))).toEqual({digs: [deepDig(1), deepDig(0), deepDig(1)], bodies: []});
    expect(editsFor(state, brick(2))).toEqual({digs: [deepDig(1), deepDig(1)], bodies: []});
    // A product that reads none of it gets nothing.
    expect(editsFor(state, brick(5))).toEqual(NO_EDITS);
    expect(editsFor(state, {type: 'features', id: {face: 0, level: 0, x: 0, y: 0}})).toEqual(NO_EDITS);
  });

  test('a fluid body comes along with the digs it fills, counted anew', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0), OPENING, WIDENING);
    expect(state.edits.bodies.length).toBe(1);
    const [body] = state.edits.bodies;
    // It is named by the revision of the edit that made it what it is.
    expect(body).toMatchObject({id: '0.3', fluid: 'water', digs: [1, 2]});
    const id = digBricks(WIDENING, DEV_PARAMETERS)[0]!;
    expect(editsFor(state, {type: 'brick', id})).toEqual({digs: [OPENING, WIDENING], bodies: [{...body!, digs: [0, 1]}]});
  });

  test('what a product gets makes the same bytes as all the edits of the world', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0), OPENING, deepDig(1), WIDENING);
    const context = volumeContext();
    for (const {identity} of state.products.values()) {
      const [some, all] = [editsFor(state, identity), state.edits].map(edits => {
        const channels = identity.type === 'patch' ? (['height', 'material'] as const) : (['material', 'density', 'fluid'] as const);
        return contentHash(
          encodeProduct(
            identity.type === 'patch'
              ? requestPatch(identity.id, channels as ['height', 'material'], {...context, edits})
              : requestBrick(identity.id as BrickId, channels as ['material', 'density', 'fluid'], {...context, edits}),
          ),
        );
      });
      expect([identityText(identity), some]).toEqual([identityText(identity), all]);
    }
  }, 20_000);

  test('a state taken before an edit does not change with it', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0));
    const before = editedState(state);
    await digAll(deepDig(1), deepDig(0));
    expect(editsFor(before, brick(0))).toEqual({digs: [deepDig(0)], bodies: []});
  });
});

describe('the edited-product index', () => {
  test('lists the products and bricks an area holds, in a stable order', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0), OPENING);
    const whole = indexFor(state, null);
    expect(whole.bricks.length).toBe(3);
    const texts = whole.products.map(entry => identityText(entry.identity));
    expect([...texts].sort()).toEqual(texts);
    expect(texts.length).toBe(state.products.size);

    // An area over the first dig holds its brick and the brick products that read it. The patches
    // the other one opened are listed everywhere.
    const {i, j, k} = deepBrick();
    const near = {i0: i, j0: j, k0: k, i1: i, j1: j, k1: k};
    const nearIndex = indexFor(state, near);
    expect(nearIndex.bricks).toEqual([{brick: deepBrick(), revision: at(1)}]);
    expect(nearIndex.products.filter(({identity}) => identity.type === 'brick').length).toBe(27);
    expect(nearIndex.products.filter(({identity}) => identity.type === 'patch').length).toBe(12);

    // An area two bricks away holds no edited brick, but products whose halo reaches into it.
    const beside = {...near, j0: j + 2, j1: j + 2};
    const besideIndex = indexFor(state, beside);
    expect(besideIndex.bricks).toEqual([]);
    const bricks = besideIndex.products.flatMap(({identity}) => (identity.type === 'brick' ? [identity.id] : []));
    expect(bricks.length).toBe(9);
    for (const id of bricks) expect(bricksReadByBrick(id).some(read => insideArea(read, beside))).toBe(true);
  });

  test('an unedited world has an empty index', () => {
    const {state} = newWorld();
    expect(indexFor(state, null)).toEqual({products: [], bricks: []});
  });

  test('every product an index names really reads something that was edited', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(3), OPENING);
    const context = volumeContext();
    const opened = new Set(applyEdit(OPENING, context).patches.map(id => identityText(patch(id))));
    for (const {identity, revision} of indexFor(state, null).products) {
      const touched =
        identity.type === 'patch'
          ? opened.has(identityText(identity))
          : bricksReadByBrick(identity.id as BrickId).some(read => state.changes.has(brickKey(read)));
      expect(touched).toBe(true);
      expect(productRevision(state, identity)).toEqual(revision);
      expect(parseIdentityText(identityText(identity))).toEqual(identity);
    }
  });

  test('the products reading a set of bricks are exactly the ones the index would re-key', async () => {
    const {state, digAll} = newWorld();
    await digAll(deepDig(0));
    const expected = brickProductsReading([deepBrick(0)]).map(id => identityText({type: 'brick', id}));
    const indexed = indexFor(state, null).products.map(entry => identityText(entry.identity));
    expect(indexed).toEqual([...expected].sort());
  });
});
