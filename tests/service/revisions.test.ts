// The read sets, the revisions they produce and the index built from them.
//
// These are the rules the acceptance items rest on — a product's revision is the newest edit among
// the edited bricks and fluid bodies it reads, including its halo, and a dig gives new keys only
// to the products that read what it changed — tested directly against the store, without HTTP.
import {describe, expect, test} from 'bun:test';
import {DEV_SEED} from '@planet/core';
import {
  identityText,
  INITIAL_REVISION,
  PROTOCOL_VERSION,
  type EditRequest,
  type ProductIdentity,
} from '@planet/protocol';
import {
  brickKey,
  bricksChangedByDig,
  bricksPerPatchEdge,
  bricksReadBy,
  bricksReadByBrick,
  bricksReadByPatch,
  editsFor,
  HALO_BRICKS,
  identitiesReadingBricks,
  indexFor,
  insideArea,
  PATCH_BRICK_DEPTH,
  patchesReading,
  PLACEHOLDER_BRICK_EDGE,
  PLACEHOLDER_MAX_LEVEL,
  productRevision,
  WorldStore,
  type WorldState,
} from '@planet/service';

const BRICK_SIZE = 32 * 0.5;

function digRequest(worldId: string, editId: string, predecessor: EditRequest['predecessor'], i: number, j: number, k: number, reach = 1): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor,
    schemaVersion: 1,
    operation: {kind: 'dig', brick: {level: 0, i, j, k}, reach},
  };
}

function newWorld(): {store: WorldStore; state: WorldState} {
  const store = new WorldStore(20);
  const world = store.createWorld(DEV_SEED, 'dev', 'owner');
  return {store, state: store.state(world.worldId)};
}

const patch = (level: number, x: number, y: number): ProductIdentity => ({
  type: 'patch',
  id: {face: 0, level, x, y},
});
const brick = (i: number, j: number, k: number): ProductIdentity => ({
  type: 'brick',
  id: {level: 0, i, j, k},
});

describe('the placeholder geometry', () => {
  test('a patch footprint halves with every level, down to one brick', () => {
    expect(bricksPerPatchEdge(0)).toBe(PLACEHOLDER_BRICK_EDGE);
    expect(bricksPerPatchEdge(1)).toBe(2);
    expect(bricksPerPatchEdge(2)).toBe(1);
    expect(PLACEHOLDER_MAX_LEVEL).toBe(2);
  });

  test('a brick product reads itself and its halo', () => {
    const read = bricksReadByBrick({level: 0, i: 1, j: 2, k: 3});
    expect(read.length).toBe(27);
    expect(read).toContainEqual({level: 0, i: 1, j: 2, k: 3});
    expect(read).toContainEqual({level: 0, i: 0, j: 1, k: 2});
    expect(read).toContainEqual({level: 0, i: 2, j: 3, k: 4});
    expect(read).not.toContainEqual({level: 0, i: 3, j: 2, k: 3});
  });

  test('a patch reads its footprint on the surface layers, plus the halo', () => {
    const read = bricksReadByPatch({face: 0, level: 0, x: 0, y: 0});
    const perSide = PLACEHOLDER_BRICK_EDGE + 2 * HALO_BRICKS;
    expect(read.length).toBe(perSide * perSide * (PATCH_BRICK_DEPTH + 1 + 2 * HALO_BRICKS));
    expect(read).toContainEqual({level: 0, i: 0, j: 0, k: 0});
    expect(read).toContainEqual({level: 0, i: -1, j: -1, k: -PATCH_BRICK_DEPTH - 1});
    expect(read).toContainEqual({level: 0, i: PLACEHOLDER_BRICK_EDGE, j: PLACEHOLDER_BRICK_EDGE, k: 1});
    expect(read).not.toContainEqual({level: 0, i: 2, j: 2, k: -PATCH_BRICK_DEPTH - 2});
  });

  test('a brick on a patch boundary is read by every patch whose footprint or halo contains it', () => {
    const patches = patchesReading({level: 0, i: 3, j: 3, k: 0}).map(p => `${p.face}.${p.level}.${p.x}.${p.y}`);
    // The one level 0 patch covers the whole region; at level 1 the brick is inside patch (1,1) and
    // outside patch (0,0); at level 2 it is inside (3,3) and in the halo of (2,2), (2,3) and (3,2).
    expect(patches).toEqual(['0.0.0.0', '0.1.1.1', '0.2.2.2', '0.2.2.3', '0.2.3.2', '0.2.3.3']);
  });

  test('a brick far below the surface layers is read by no patch', () => {
    expect(patchesReading({level: 0, i: 0, j: 0, k: -PATCH_BRICK_DEPTH - 2})).toEqual([]);
  });

  test('a dig changes the bricks its sphere touches, and nothing further', () => {
    const operation = {kind: 'dig' as const, brick: {level: 0, i: 0, j: 0, k: 0}, reach: 1};
    const changed = bricksChangedByDig(operation, BRICK_SIZE);
    expect(changed).toContainEqual({level: 0, i: 0, j: 0, k: 0});
    for (const brick of changed) {
      expect(Math.abs(brick.i)).toBeLessThanOrEqual(1);
      expect(Math.abs(brick.j)).toBeLessThanOrEqual(1);
      expect(Math.abs(brick.k)).toBeLessThanOrEqual(1);
    }
    // A sphere of one brick's radius reaches the face, edge and corner neighbours but not beyond.
    expect(changed).toContainEqual({level: 0, i: 1, j: 0, k: 0});
    expect(changed).toContainEqual({level: 0, i: 1, j: 1, k: 1});
    expect(changed).not.toContainEqual({level: 0, i: 2, j: 0, k: 0});

    const single = bricksChangedByDig({...operation, reach: 0}, BRICK_SIZE);
    expect(single).toEqual([{level: 0, i: 0, j: 0, k: 0}]);
  });
});

describe('product revisions', () => {
  test('a product nothing has touched has no revision, and uses the planet key', () => {
    const {state} = newWorld();
    expect(productRevision(state, patch(0, 0, 0))).toBeNull();
    expect(productRevision(state, brick(0, 0, 0))).toBeNull();
  });

  test('a dig gives a revision to the products that read the changed bricks, and to no others', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 0, 0, 0));

    expect(productRevision(state, patch(0, 0, 0))).toEqual({epoch: 0, sequence: 1});
    expect(productRevision(state, brick(0, 0, 0))).toEqual({epoch: 0, sequence: 1});
    // A brick whose halo touches a changed brick is re-keyed too.
    expect(productRevision(state, brick(2, 0, 0))).toEqual({epoch: 0, sequence: 1});
    // A brick two away from the dig reads nothing that changed.
    expect(productRevision(state, brick(3, 3, -2))).toBeNull();
    // And neither does a patch over it.
    expect(productRevision(state, patch(2, 3, 3))).toBeNull();
  });

  test('a revision is the newest edit among everything the product reads', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 0, 0, 0));
    await store.submit(digRequest(worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}, 1, 0, 0));

    // Both digs reach the origin brick, so everything that reads it moves to the second revision.
    expect(productRevision(state, patch(0, 0, 0))).toEqual({epoch: 0, sequence: 2});
    expect(productRevision(state, brick(0, 0, 0))).toEqual({epoch: 0, sequence: 2});
    expect(state.bricks.get(brickKey({level: 0, i: 0, j: 0, k: 0}))?.revision).toEqual({epoch: 0, sequence: 2});
    expect(state.bricks.get(brickKey({level: 0, i: 1, j: 0, k: 0}))?.revision).toEqual({epoch: 0, sequence: 2});
    // A brick only the first dig reached keeps the first revision, and so does everything that
    // reads it and nothing newer.
    expect(state.bricks.get(brickKey({level: 0, i: -1, j: 0, k: 0}))?.revision).toEqual({epoch: 0, sequence: 1});
    expect(productRevision(state, brick(-1, 0, 0))).toEqual({epoch: 0, sequence: 2});
  });

  test('a fluid body gives a revision to the products that read its bricks', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    const request: EditRequest = {
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: 'edit-1',
      predecessor: {kind: 'revision', revision: INITIAL_REVISION},
      schemaVersion: 1,
      operation: {
        kind: 'fluid.level',
        body: 'body-1',
        level: -4,
        bricks: [{level: 0, i: 2, j: 2, k: -1}],
      },
    };
    await store.submit(request);

    expect(productRevision(state, brick(2, 2, -1))).toEqual({epoch: 0, sequence: 1});
    expect(productRevision(state, brick(3, 3, -1))).toEqual({epoch: 0, sequence: 1});
    expect(productRevision(state, brick(4, 4, -1))).toBeNull();
    // The patch over that column reads the brick too, so it is re-keyed; a patch two columns away
    // reads nothing the body covers and keeps the planet key.
    expect(productRevision(state, patch(2, 2, 2))).toEqual({epoch: 0, sequence: 1});
    expect(productRevision(state, patch(2, 0, 0))).toBeNull();

    // A later edit that moves the level re-keys the same products.
    const lowered: EditRequest = {
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: 'edit-2',
      predecessor: {kind: 'edit', editId: 'edit-1'},
      schemaVersion: 1,
      operation: {
        kind: 'fluid.level',
        body: 'body-1',
        level: -8,
        bricks: [{level: 0, i: 2, j: 2, k: -1}],
      },
    };
    await store.submit(lowered);
    expect(productRevision(state, brick(2, 2, -1))).toEqual({epoch: 0, sequence: 2});
  });
});

describe('the edited state a product reads', () => {
  test('digs arrive in application order, and fluid bodies in a stable order', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 0, 0, 0));
    await store.submit({
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: 'edit-2',
      predecessor: {kind: 'edit', editId: 'edit-1'},
      schemaVersion: 1,
      operation: {kind: 'fluid.level', body: 'b-body', level: 1, bricks: [{level: 0, i: 0, j: 0, k: 0}]},
    });
    await store.submit({
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: 'edit-3',
      predecessor: {kind: 'edit', editId: 'edit-2'},
      schemaVersion: 1,
      operation: {kind: 'fluid.level', body: 'a-body', level: 2, bricks: [{level: 0, i: 0, j: 0, k: 0}]},
    });
    await store.submit(digRequest(worldId, 'edit-4', {kind: 'edit', editId: 'edit-3'}, 0, 0, 0));

    const edits = editsFor(state, brick(0, 0, 0));
    expect(edits.digs.length).toBe(2);
    expect(edits.digs[0]?.brick).toEqual({level: 0, i: 0, j: 0, k: 0});
    expect(edits.fluids.map(fluid => fluid.body)).toEqual(['a-body', 'b-body']);
    expect(edits.fluids[0]?.level).toBe(2);

    // A product that reads none of it gets nothing.
    expect(editsFor(state, brick(3, 3, -2))).toEqual({digs: [], fluids: []});
  });
});

describe('the edited-product index', () => {
  test('lists the products and bricks an area holds, in a stable order', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 0, 0, 0));

    const whole = indexFor(state, null);
    expect(whole.products.length).toBeGreaterThan(0);
    expect(whole.bricks.length).toBeGreaterThan(0);
    const texts = whole.products.map(entry => identityText(entry.identity));
    expect([...texts].sort()).toEqual(texts);
    expect(whole.products.every(entry => entry.revision.epoch === 0 && entry.revision.sequence === 1)).toBe(true);

    // An area over the dig holds the edited bricks and the products that read them.
    const near = {i0: -1, j0: -1, k0: -1, i1: 1, j1: 1, k1: 1};
    const nearIndex = indexFor(state, near);
    expect(nearIndex.products.length).toBeGreaterThan(0);
    expect(nearIndex.bricks.length).toBeGreaterThan(0);

    // An area away from the dig holds no edited brick, and lists only products that read something
    // inside it — a coarse patch over the whole region qualifies, the brick at the dig does not.
    const far = {i0: 3, j0: 3, k0: -2, i1: 3, j1: 3, k1: -2};
    const farIndex = indexFor(state, far);
    expect(farIndex.bricks).toEqual([]);
    expect(farIndex.products.map(entry => identityText(entry.identity))).not.toContain('brick:0.0.0.0');
    for (const entry of farIndex.products) {
      expect(bricksReadBy(entry.identity).some(read => insideArea(read, far))).toBe(true);
    }
  });

  test('an unedited world has an empty index', () => {
    const {state} = newWorld();
    expect(indexFor(state, null)).toEqual({products: [], bricks: []});
  });

  test('every product an index names really reads something that was edited', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 1, 1, 0));

    for (const entry of indexFor(state, null).products) {
      const read = new Set(bricksReadBy(entry.identity).map(brickKey));
      const touched = [...state.bricks.keys()].some(key => read.has(key));
      expect(touched).toBe(true);
      expect(productRevision(state, entry.identity)).toEqual(entry.revision);
    }
  });

  test('the products reading a set of bricks are exactly the ones the index would re-key', async () => {
    const {store, state} = newWorld();
    const worldId = state.world.worldId;
    await store.submit(digRequest(worldId, 'edit-1', {kind: 'revision', revision: INITIAL_REVISION}, 0, 0, 0));

    const changed = [...state.bricks.keys()].map(key => {
      const [level, i, j, k] = key.split('.').map(Number);
      return {level: level ?? 0, i: i ?? 0, j: j ?? 0, k: k ?? 0};
    });
    const expected = identitiesReadingBricks(changed).map(identityText);
    const indexed = indexFor(state, null).products.map(entry => identityText(entry.identity));
    expect(indexed).toEqual([...expected].sort());
  });
});
