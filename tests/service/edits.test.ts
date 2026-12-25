// The edit endpoint: dedupe, the predecessor algebra, and what an edit changes.
import {afterEach, describe, expect, test} from 'bun:test';
import {contentHash, DEV_SEED} from '@planet/core';
import {
  decodeBase64,
  formatProductKey,
  HEADERS,
  identityText,
  parseEditResponse,
  planetKey,
  PROTOCOL_VERSION,
  worldKey,
  type EditRequest,
  type EditResponse,
  type ProductRef,
  type WorldResponse,
} from '@planet/protocol';
import {startService, WorldStore, type Service} from '@planet/service';

const running: Service[] = [];
function start(holdMs = 60): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 8}, {holdMs});
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

async function createWorld(service: Service, profile: 'release' | 'dev' = 'dev'): Promise<WorldResponse> {
  const response = await fetch(`${service.url}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile}),
  });
  return (await response.json()) as WorldResponse;
}

function dig(worldId: string, editId: string, predecessor: EditRequest['predecessor'], brick = {level: 0, i: 0, j: 0, k: 0}, reach = 1): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor,
    schemaVersion: 1,
    operation: {kind: 'dig', brick, reach},
  };
}

async function postEdit(service: Service, request: EditRequest): Promise<{status: number; body: EditResponse}> {
  const response = await fetch(`${service.url}/edits`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(request),
  });
  const body = (await response.json()) as EditResponse;
  return {status: response.status, body};
}

/** Waits until the service is holding this many early edits for a world. */
async function holding(service: Service, worldId: string, count: number): Promise<void> {
  while (service.worlds.state(worldId).pending.length < count) await Bun.sleep(1);
}

const PATCH: ProductRef = {type: 'patch', id: {face: 0, level: 0, x: 0, y: 0}, channels: ['height', 'material']};

describe('applying an edit', () => {
  test('returns the outcome, the new revision, the index changes and the rebuilt products', async () => {
    const service = start();
    const world = await createWorld(service);
    const {status, body} = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(status).toBe(200);
    expect(parseEditResponse(body)).toEqual({ok: true, value: body});

    expect(body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});
    expect(body.worldRevision).toEqual({epoch: 0, sequence: 1});
    expect(body.indexChanges.length).toBeGreaterThan(0);
    expect(body.rebuiltProducts.length).toBeGreaterThan(0);

    for (const product of body.rebuiltProducts) {
      const bytes = decodeBase64(product.bytes);
      expect(bytes).not.toBeNull();
      expect(contentHash(bytes!)).toBe(product.contentHash);
      expect(product.key.startsWith(`w:${world.worldId}:`)).toBe(true);
    }
    expect(service.worlds.head(world.worldId)).toEqual({revision: {epoch: 0, sequence: 1}, latestEditId: 'edit-1'});
  });

  test('re-keys only the products that read the changed bricks', async () => {
    const service = start();
    const world = await createWorld(service);
    const {body} = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));

    const rekeyed = body.indexChanges
      .flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : []));
    // The dig reaches the bricks under the patch at the origin and its halo, and nothing further.
    expect(rekeyed).toContain('patch:0.0.0.0');
    expect(rekeyed).toContain('brick:0.0.0.0');
    expect(rekeyed).not.toContain('patch:0.2.3.3');
    expect(rekeyed).not.toContain('brick:0.3.3.-2');

    const edited = body.indexChanges.flatMap(change => (change.kind === 'brick' ? [change.brick] : []));
    expect(edited.length).toBeGreaterThan(0);
    for (const brick of edited) {
      expect(Math.abs(brick.i)).toBeLessThanOrEqual(1);
      expect(Math.abs(brick.j)).toBeLessThanOrEqual(1);
      expect(Math.abs(brick.k)).toBeLessThanOrEqual(1);
    }
  });

  test('a product that reads the changed bricks has different bytes at its new revision', async () => {
    const service = start();
    const world = await createWorld(service);
    const planetScoped = formatProductKey(planetKey(world.planetId, PATCH));
    const before = await fetch(`${service.url}/products?key=${encodeURIComponent(planetScoped)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    const hashBefore = before.headers.get(HEADERS.productHash);

    const {body} = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    const after = await fetch(`${service.url}/products?key=${encodeURIComponent(body.rebuiltProducts[0]!.key)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    expect(after.status).toBe(200);
    expect(after.headers.get(HEADERS.productHash)).not.toBe(hashBefore);
  });

  test('a fluid level changes the products that read the body, and only those', async () => {
    const service = start();
    const world = await createWorld(service);
    const request: EditRequest = {
      protocolVersion: PROTOCOL_VERSION,
      worldId: world.worldId,
      editId: 'edit-1',
      predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
      schemaVersion: 1,
      operation: {
        kind: 'fluid.level',
        body: 'body-1',
        level: 4,
        bricks: [{level: 0, i: 0, j: 0, k: 0}],
      },
    };
    const {body} = await postEdit(service, request);
    expect(body.outcome.status).toBe('applied');
    const rekeyed = body.indexChanges.flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : []));
    expect(rekeyed).toContain('brick:0.0.0.0');
    expect(rekeyed).not.toContain('brick:0.3.3.0');

    // The fluid channel of that brick now shows water below the level.
    const brickKey = formatProductKey(worldKey(world.worldId, {type: 'brick', id: {level: 0, i: 0, j: 0, k: 0}, channels: ['fluid']}, {epoch: 0, sequence: 1}));
    const response = await fetch(`${service.url}/products?key=${encodeURIComponent(brickKey)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    expect(response.status).toBe(200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.some(byte => byte === 1)).toBe(true);
  });

  test('refuses what it cannot apply', async () => {
    const service = start();
    const world = await createWorld(service);
    const good = dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}});

    const tooFar = await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'revision', revision: {epoch: 0, sequence: 0}}, undefined, 9));
    expect(tooFar.status).toBe(400);
    expect((tooFar.body as unknown as {error: string}).error).toMatch(/at most 8 bricks/);

    for (const body of [
      'not json',
      [],
      {...good, protocolVersion: '2'},
      {...good, schemaVersion: 2},
      {...good, worldId: 'has a space'},
      {...good, operation: {kind: 'fill'}},
      {...good, predecessor: {kind: 'now'}},
    ]) {
      const response = await fetch(`${service.url}/edits`, {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }

    const unknownWorld = await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({...good, worldId: 'nope'}),
    });
    expect(unknownWorld.status).toBe(404);
    expect((await fetch(`${service.url}/edits`)).status).toBe(405);
  });
});

describe('edits that overlap', () => {
  const cavity = [{level: 0, i: 0, j: 0, k: 0}];
  const cases: [string, EditRequest['operation'], EditRequest['operation']][] = [
    [
      'digs',
      {kind: 'dig', brick: {level: 0, i: 0, j: 0, k: 0}, reach: 0},
      {kind: 'dig', brick: {level: 0, i: 1, j: 0, k: 0}, reach: 0},
    ],
    [
      'levels of one fluid body',
      {kind: 'fluid.level', body: 'body-1', level: 4, bricks: cavity},
      {kind: 'fluid.level', body: 'body-1', level: -8, bricks: cavity},
    ],
  ];

  test.each(cases)('%s: what is rebuilt for the earlier one holds nothing of the later', async (_label, earlier, later) => {
    const service = start(5_000);
    const edit = (worldId: string, sequence: 1 | 2): EditRequest => ({
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: `edit-${sequence}`,
      predecessor:
        sequence === 1 ? {kind: 'revision', revision: {epoch: 0, sequence: 0}} : {kind: 'edit', editId: 'edit-1'},
      schemaVersion: 1,
      operation: sequence === 1 ? earlier : later,
    });

    // The later edit is already waiting when the earlier one arrives, so both are in the world
    // before a single product has been rebuilt: as much as two edits can overlap.
    const world = await createWorld(service);
    const waiting = service.worlds.submit(edit(world.worldId, 2));
    const {body} = await postEdit(service, edit(world.worldId, 1));
    expect(body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});
    // It changed what the earlier edit rebuilds, or there would be nothing here to get wrong.
    expect((await waiting).indexChanges).toContainEqual({
      kind: 'product',
      identity: {type: 'brick', id: {level: 0, i: 0, j: 0, k: 0}},
      revision: {epoch: 0, sequence: 2},
    });

    // The earlier edit alone, in another world on the same planet, says what each key must hold.
    const quiet = await createWorld(service);
    await service.worlds.submit(edit(quiet.worldId, 1));
    expect(body.rebuiltProducts.length).toBeGreaterThan(0);
    for (const product of body.rebuiltProducts) {
      const key = product.key.replace(world.worldId, quiet.worldId);
      const response = await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {
        headers: {[HEADERS.worldId]: quiet.worldId},
      });
      expect({key, hash: product.contentHash}).toEqual({key, hash: response.headers.get(HEADERS.productHash)!});
    }
  });
});

describe('the retry record', () => {
  test('a retried edit returns the recorded outcome and is not applied twice', async () => {
    const service = start();
    const world = await createWorld(service);
    const request = dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}});

    const first = await postEdit(service, request);
    expect(first.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});

    const retry = await postEdit(service, request);
    expect(retry.status).toBe(200);
    expect(retry.body.outcome).toEqual(first.body.outcome);
    expect(retry.body.worldRevision).toEqual({epoch: 0, sequence: 1});
    expect(retry.body.indexChanges).toEqual([]);
    expect(retry.body.rebuiltProducts).toEqual([]);
    expect(service.worlds.head(world.worldId)).toEqual({revision: {epoch: 0, sequence: 1}, latestEditId: 'edit-1'});

    // The index still has exactly the bricks the first attempt touched.
    const state = service.worlds.state(world.worldId);
    expect(state.digLog.length).toBe(1);
    expect(state.bricks.size).toBe(first.body.indexChanges.filter(change => change.kind === 'brick').length);
  });

  test('a changed predecessor with the same id still returns the recorded outcome', async () => {
    const service = start();
    const world = await createWorld(service);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));

    // The client lost the answer to edit-2 and resends it naming what it now believes came before:
    // the head, which would let the edit in a second time if its id were not looked up first.
    const head: EditRequest['predecessor'] = {kind: 'revision', revision: {epoch: 0, sequence: 2}};
    const resent = await postEdit(service, dig(world.worldId, 'edit-2', head, {level: 0, i: 1, j: 1, k: 0}));
    expect(resent.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect(service.worlds.head(world.worldId).revision).toEqual({epoch: 0, sequence: 2});
  });

  test('an edit resent while its first copy is held applies once, and every copy is told so', async () => {
    const service = start(5_000);
    const world = await createWorld(service);
    const early = dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}, {level: 0, i: 1, j: 0, k: 0}, 0);

    // The client lost its connection and sent the edit again, so two copies wait for edit-1.
    const copies = [postEdit(service, early), postEdit(service, early)];
    await holding(service, world.worldId, 2);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}, undefined, 0));

    const applied: EditResponse['outcome'] = {status: 'applied', revision: {epoch: 0, sequence: 2}};
    expect((await Promise.all(copies)).map(copy => copy.body.outcome)).toEqual([applied, applied]);
    // The record says what the world says, so a later retry is told the same.
    expect((await postEdit(service, early)).body.outcome).toEqual(applied);
    expect(service.worlds.head(world.worldId)).toEqual({revision: {epoch: 0, sequence: 2}, latestEditId: 'edit-2'});
    expect(service.worlds.state(world.worldId).digLog.length).toBe(2);
  });

  test('a held copy is answered from the record once a copy with another predecessor is decided', async () => {
    const store = new WorldStore(1_000);
    const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');

    // The first copy waits for an edit that never comes. The client then resends the same edit,
    // naming the revision it has seen since.
    const first = store.submit(dig(worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    const resent = await store.submit(dig(worldId, 'edit-2', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(resent.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});

    // Told to try again, the client would only learn on its next attempt that the edit is in.
    expect((await first).outcome).toEqual(resent.outcome);
    expect((await first).duplicate).toBe(true);
    expect(store.state(worldId).digLog.length).toBe(1);
  });
});

describe('the predecessor algebra', () => {
  test('an edit whose predecessor never arrives gets a retryable answer and no recorded outcome', async () => {
    const service = start(30);
    const world = await createWorld(service);
    const early = await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    expect(early.status).toBe(200);
    expect(early.body.outcome.status).toBe('retry');
    expect(early.body.worldRevision).toEqual({epoch: 0, sequence: 0});

    // It is not held any longer either, so its predecessor arriving now does not bring it in.
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(service.worlds.head(world.worldId).latestEditId).toBe('edit-1');

    // Nothing was recorded: the same id, sent again with a predecessor that has since arrived,
    // applies rather than returning the retry.
    const again = await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    expect(again.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
  });

  test('an early edit is held until its predecessor arrives, and then applies in order', async () => {
    const service = start(5_000);
    const world = await createWorld(service);

    const second = postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}, {level: 0, i: 1, j: 0, k: 0}));
    // The second edit is held; the first arrives well inside the hold.
    await Bun.sleep(20);
    const first = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    const arrived = await second;

    expect(first.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});
    expect(arrived.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect(service.worlds.head(world.worldId).latestEditId).toBe('edit-2');
  });

  test('a chain that arrives backwards applies in order once its first edit is in', async () => {
    const store = new WorldStore(1_000);
    const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');
    const third = store.submit(dig(worldId, 'edit-3', {kind: 'edit', editId: 'edit-2'}));
    const second = store.submit(dig(worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    await store.submit(dig(worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));

    expect((await second).outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect((await third).outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 3}});
  });

  test('an edit whose predecessor is no longer the latest is rejected, and the rejection is recorded', async () => {
    const service = start();
    const world = await createWorld(service);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));

    const late = await postEdit(service, dig(world.worldId, 'edit-3', {kind: 'edit', editId: 'edit-1'}));
    expect(late.body.outcome.status).toBe('rejected');
    expect(late.body.outcome.status === 'rejected' && late.body.outcome.reason).toMatch(/no longer the world's latest edit/);
    expect(late.body.worldRevision).toEqual({epoch: 0, sequence: 2});

    // A rejected edit is recorded, so a retry returns the same answer rather than trying again.
    const retry = await postEdit(service, dig(world.worldId, 'edit-3', {kind: 'edit', editId: 'edit-1'}));
    expect(retry.body.outcome).toEqual(late.body.outcome);
    expect(service.worlds.head(world.worldId).revision).toEqual({epoch: 0, sequence: 2});
  });

  test('every edit chained after a rejection is rejected too', async () => {
    const service = start();
    const world = await createWorld(service);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    const rejected = await postEdit(service, dig(world.worldId, 'edit-3', {kind: 'edit', editId: 'edit-1'}));
    expect(rejected.body.outcome.status).toBe('rejected');

    const chained = await postEdit(service, dig(world.worldId, 'edit-4', {kind: 'edit', editId: 'edit-3'}));
    expect(chained.body.outcome.status).toBe('rejected');
    expect(chained.body.outcome.status === 'rejected' && chained.body.outcome.reason).toMatch(/was rejected/);
    expect(service.worlds.head(world.worldId).revision).toEqual({epoch: 0, sequence: 2});
  });

  test('an edit held behind one that is then rejected is rejected with it', async () => {
    const store = new WorldStore(1_000);
    const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');
    const untouched: EditRequest['predecessor'] = {kind: 'revision', revision: {epoch: 0, sequence: 0}};
    await store.submit(dig(worldId, 'edit-1', untouched));

    const chained = store.submit(dig(worldId, 'edit-3', {kind: 'edit', editId: 'edit-2'}));
    expect((await store.submit(dig(worldId, 'edit-2', untouched))).outcome.status).toBe('rejected');

    // Decided with its predecessor, rather than told at the end of the hold that it never arrived.
    expect((await chained).outcome).toEqual({status: 'rejected', reason: 'predecessor edit-2 was rejected'});
  });

  test('a revision predecessor that is behind the head is rejected, and one ahead is held', async () => {
    const service = start(30);
    const world = await createWorld(service);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));

    const behind = await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(behind.body.outcome.status).toBe('rejected');
    expect(behind.body.outcome.status === 'rejected' && behind.body.outcome.reason).toMatch(/moved past revision 0\.0/);

    const ahead = await postEdit(service, dig(world.worldId, 'edit-3', {kind: 'revision', revision: {epoch: 0, sequence: 9}}));
    expect(ahead.body.outcome.status).toBe('retry');
  });
});

describe('dev and release worlds', () => {
  test('have different planetIds, and an edit in one never reaches the other', async () => {
    const service = start();
    const dev = await createWorld(service, 'dev');
    const release = await createWorld(service, 'release');
    expect(dev.planetId).not.toBe(release.planetId);

    const devKey = formatProductKey(planetKey(dev.planetId, PATCH));
    const releaseKey = formatProductKey(planetKey(release.planetId, PATCH));
    expect(devKey).not.toBe(releaseKey);

    const before = await fetch(`${service.url}/products?key=${encodeURIComponent(releaseKey)}`, {
      headers: {[HEADERS.worldId]: release.worldId},
    });
    const hashBefore = before.headers.get(HEADERS.productHash);

    await postEdit(service, dig(dev.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));

    // The release world is untouched: its product is still unedited, under the planet key, with the
    // bytes it had before the dev world was dug.
    const after = await fetch(`${service.url}/products?key=${encodeURIComponent(releaseKey)}`, {
      headers: {[HEADERS.worldId]: release.worldId},
    });
    expect(after.status).toBe(200);
    expect(after.headers.get(HEADERS.productHash)).toBe(hashBefore);

    // And the dev world's product is keyed by its own revision, never by the release planet's.
    const devStale = await fetch(`${service.url}/products?key=${encodeURIComponent(devKey)}`, {
      headers: {[HEADERS.worldId]: dev.worldId},
    });
    expect(devStale.status).toBe(409);
  });
});
