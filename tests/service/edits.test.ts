// The edit endpoint: dedupe, the predecessor algebra, and what an edit changes.
import {afterEach, describe, expect, test} from 'bun:test';
import {contentHash, decodeProduct, DEV_PARAMETERS, DEV_SEED, digBricks, type DigOperation} from '@planet/core';
import {
  decodeBase64,
  EDIT_SCHEMA_VERSION,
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
import {applyHere, deepBrick, deepDig, OPENED, OPENING, PLANET_DATA, TOO_LARGE, WIDENING} from './digging.ts';

const running: Service[] = [];
function start(holdMs = 60): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 64, planetData: PLANET_DATA}, {holdMs});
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

function dig(worldId: string, editId: string, predecessor: EditRequest['predecessor'], operation: DigOperation = OPENING): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor,
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation,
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
  while (service.worlds.state(worldId).waiting.length < count) await Bun.sleep(1);
}

const PATCH: ProductRef = {type: 'patch', id: OPENED, channels: ['height', 'material']};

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
      const packed = decodeBase64(product.bytes);
      expect(packed).not.toBeNull();
      expect(contentHash(Bun.gunzipSync(new Uint8Array(packed!)))).toBe(product.contentHash);
      expect(product.key.startsWith(`w:${world.worldId}:`)).toBe(true);
    }
    expect(service.worlds.head(world.worldId)).toEqual({revision: {epoch: 0, sequence: 1}, latestEditId: 'edit-1'});
  });

  test('re-keys only the products that read the changed bricks', async () => {
    const service = start();
    const world = await createWorld(service);
    const {body} = await postEdit(
      service,
      dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}, deepDig()),
    );

    const rekeyed = body.indexChanges
      .flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : []));
    // The dig is in the middle of its brick, so what it changes is that brick alone, and what reads
    // it are the 27 products around it. Nothing on the surface does.
    const {level, i, j, k} = deepBrick();
    expect(rekeyed.length).toBe(27);
    expect(rekeyed).toContain(identityText({type: 'brick', id: deepBrick()}));
    expect(rekeyed).toContain(`brick:${level}.${i + 1}.${j - 1}.${k + 1}`);
    expect(rekeyed).not.toContain(`brick:${level}.${i + 2}.${j}.${k}`);
    const edited = body.indexChanges.flatMap(change => (change.kind === 'brick' ? [change.brick] : []));
    expect(edited).toEqual([deepBrick()]);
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
    const rebuilt = body.rebuiltProducts.find(({key}) => key.includes(`:${identityText({type: 'patch', id: OPENED})}:`))!;
    const after = await fetch(`${service.url}/products?key=${encodeURIComponent(rebuilt.key)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    expect(after.status).toBe(200);
    expect(after.headers.get(HEADERS.productHash)).not.toBe(hashBefore);
  });

  test('water that comes in is in the products that read it', async () => {
    const service = start();
    const world = await createWorld(service);
    const {body} = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(body.outcome.status).toBe('applied');
    const brick: ProductRef = {type: 'brick', id: digBricks(OPENING, DEV_PARAMETERS)[0]!, channels: ['material', 'fluid']};
    const key = formatProductKey(worldKey(world.worldId, brick, {epoch: 0, sequence: 1}));
    const response = await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    expect(response.status).toBe(200);
    const product = decodeProduct(new Uint8Array(await response.arrayBuffer()));
    if (product.type !== 'brick') throw new Error('expected a brick');
    const flooded = product.material!.filter((material, at) => material === 0 && product.fluid![at] === 1).length;
    expect(flooded).toBeGreaterThan(0);
  });

  test('refuses what it cannot apply', async () => {
    const service = start();
    const world = await createWorld(service);
    const good = dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}});

    const tooFar = await postEdit(service, dig(world.worldId, 'edit-2', {kind: 'revision', revision: {epoch: 0, sequence: 0}}, TOO_LARGE));
    expect(tooFar.status).toBe(400);
    expect((tooFar.body as unknown as {error: string}).error).toMatch(/at most 8 bricks/);

    // Nothing is recorded, so nobody can chain an edit to it.
    expect(service.worlds.state(world.worldId).outcomes.size).toBe(0);

    for (const body of [
      'not json',
      [],
      {...good, protocolVersion: undefined},
      {...good, schemaVersion: '2'},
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

describe('an edit of another version', () => {
  const FIRST: EditRequest['predecessor'] = {kind: 'revision', revision: {epoch: 0, sequence: 0}};
  const post = (service: Service, body: unknown): Promise<{status: number; body: EditResponse}> =>
    postEdit(service, body as EditRequest);

  test('that has no outcome is answered with 426, so that the browser keeps it, and nothing is recorded', async () => {
    const service = start();
    const world = await createWorld(service);
    const good = dig(world.worldId, 'edit-1', FIRST);
    for (const body of [
      {...good, protocolVersion: '2'},
      {...good, schemaVersion: 1},
      {...good, schemaVersion: 3},
      // What another version means by the rest, and how much room it takes, is not known here.
      {...good, schemaVersion: 3, predecessor: null, operation: {kind: 'fill'}},
      {...good, schemaVersion: 3, operation: 'x'.repeat(20_000)},
    ]) {
      expect((await post(service, body)).status).toBe(426);
    }
    expect(service.worlds.state(world.worldId).outcomes.size).toBe(0);
    expect((await postEdit(service, good)).body.outcome.status).toBe('applied');
  });

  test('or one that would be refused today gets the outcome its id has, applied or rejected', async () => {
    const service = start();
    const world = await createWorld(service);
    const applied = dig(world.worldId, 'edit-1', FIRST);
    const rejected = dig(world.worldId, 'edit-2', FIRST);
    const outcomes = [(await postEdit(service, applied)).body.outcome, (await postEdit(service, rejected)).body.outcome];
    expect(outcomes.map(({status}) => status)).toEqual(['applied', 'rejected']);

    for (const [index, edit] of [applied, rejected].entries()) {
      for (const change of [
        {protocolVersion: '2'},
        {schemaVersion: 3},
        {operation: TOO_LARGE},
        {operation: {kind: 'fill'}},
        {predecessor: null},
        {operation: 'x'.repeat(20_000)},
      ]) {
        const {status, body} = await post(service, {...edit, ...change});
        expect(status).toBe(200);
        expect(parseEditResponse(body)).toEqual({ok: true, value: body});
        expect(body).toMatchObject({
          editId: edit.editId,
          schemaVersion: EDIT_SCHEMA_VERSION,
          outcome: outcomes[index]!,
          worldRevision: {epoch: 0, sequence: 1},
          indexChanges: [],
          rebuiltProducts: [],
        });
      }
    }
    expect(service.worlds.state(world.worldId).applied.size).toBe(1);
    expect(service.worlds.state(world.worldId).outcomes.size).toBe(2);
  });
});

describe('edits that overlap', () => {
  const cases: [string, DigOperation, DigOperation][] = [
    ['digs', deepDig(0), deepDig(1)],
    ['digs the sea fills', OPENING, WIDENING],
  ];

  test.each(cases)('%s: what is rebuilt for the earlier one holds nothing of the later', async (_label, earlier, later) => {
    const service = start(5_000);
    const edit = (worldId: string, sequence: 1 | 2): EditRequest => ({
      protocolVersion: PROTOCOL_VERSION,
      worldId,
      editId: `edit-${sequence}`,
      predecessor:
        sequence === 1 ? {kind: 'revision', revision: {epoch: 0, sequence: 0}} : {kind: 'edit', editId: 'edit-1'},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation: sequence === 1 ? earlier : later,
    });

    // The later edit is already waiting when the earlier one arrives, and no product is made until
    // both are in the world: as much as two edits can overlap.
    const world = await createWorld(service);
    const waiting = service.worlds.submit(edit(world.worldId, 2));
    const run = service.pool.run.bind(service.pool);
    service.pool.run = async (job, options) => {
      if (job.kind === 'product') await waiting;
      return run(job, options);
    };
    const {body} = await postEdit(service, edit(world.worldId, 1));
    service.pool.run = run;
    expect(body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});
    // It changed what the earlier edit rebuilds, or there would be nothing here to get wrong.
    expect((await waiting).indexChanges).toContainEqual({
      kind: 'product',
      identity: {type: 'brick', id: digBricks(earlier, DEV_PARAMETERS)[0]!},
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
    expect(state.applied.size).toBe(1);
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
    const resent = await postEdit(service, dig(world.worldId, 'edit-2', head, deepDig(1)));
    expect(resent.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect(service.worlds.head(world.worldId).revision).toEqual({epoch: 0, sequence: 2});
  });

  test('an edit resent while its first copy is held applies once, and every copy is told so', async () => {
    const service = start(5_000);
    const world = await createWorld(service);
    const early = dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}, deepDig(1));

    // The client lost its connection and sent the edit again, so two copies wait for edit-1.
    const copies = [postEdit(service, early), postEdit(service, early)];
    await holding(service, world.worldId, 2);
    await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}, deepDig(0)));

    const applied: EditResponse['outcome'] = {status: 'applied', revision: {epoch: 0, sequence: 2}};
    expect((await Promise.all(copies)).map(copy => copy.body.outcome)).toEqual([applied, applied]);
    // The record says what the world says, so a later retry is told the same.
    expect((await postEdit(service, early)).body.outcome).toEqual(applied);
    expect(service.worlds.head(world.worldId)).toEqual({revision: {epoch: 0, sequence: 2}, latestEditId: 'edit-2'});
    expect(service.worlds.state(world.worldId).applied.size).toBe(2);
  });

  test('a held copy is answered from the record once a copy with another predecessor is decided', async () => {
    const store = new WorldStore(applyHere(), 1_000);
    const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');

    // The first copy waits for an edit that never comes. The client then resends the same edit,
    // naming the revision it has seen since.
    const first = store.submit(dig(worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));
    const resent = await store.submit(dig(worldId, 'edit-2', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    expect(resent.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});

    // Told to try again, the client would only learn on its next attempt that the edit is in.
    expect((await first).outcome).toEqual(resent.outcome);
    expect((await first).duplicate).toBe(true);
    expect(store.state(worldId).applied.size).toBe(1);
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

    const second = postEdit(service, dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}, deepDig(1)));
    // The second edit is held; the first arrives well inside the hold.
    await Bun.sleep(20);
    const first = await postEdit(service, dig(world.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));
    const arrived = await second;

    expect(first.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 1}});
    expect(arrived.body.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect(service.worlds.head(world.worldId).latestEditId).toBe('edit-2');
  });

  test('a chain that arrives backwards applies in order once its first edit is in', async () => {
    const store = new WorldStore(applyHere(), 1_000);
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
    const store = new WorldStore(applyHere(), 1_000);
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
    expect(devKey).not.toBe(formatProductKey(planetKey(release.planetId, PATCH)));

    await postEdit(service, dig(dev.worldId, 'edit-1', {kind: 'revision', revision: {epoch: 0, sequence: 0}}));

    // The release world is untouched: at its first revision, with nothing in its index.
    const state = service.worlds.state(release.worldId);
    expect(state.head).toEqual({revision: {epoch: 0, sequence: 0}, latestEditId: null});
    expect([state.products.size, state.bricks.size, state.edits.digs.length]).toEqual([0, 0, 0]);

    // And the dev world's product is keyed by its own revision, never by the release planet's.
    const devStale = await fetch(`${service.url}/products?key=${encodeURIComponent(devKey)}`, {
      headers: {[HEADERS.worldId]: dev.worldId},
    });
    expect(devStale.status).toBe(409);
  });
});
