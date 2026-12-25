// The client against a real service: what it asks for, what it verifies, and what it keeps.
import {afterEach, describe, expect, test} from 'bun:test';
import {brickIdToString, cavityBricks, cellAt, cellBounds, contentHash, decodeProduct, DEV_SEED, encodeProduct, requestPatch, type DigOperation} from '@planet/core';
import {
  EDIT_SCHEMA_VERSION,
  formatProductKey,
  formatServerTiming,
  HEADERS,
  identityOf,
  identityText,
  parseProductKey,
  planetKey,
  PROTOCOL_VERSION,
  worldKey,
  type EditRequest,
  type EventMessage,
  type ProductRef,
  type WorldResponse,
} from '@planet/protocol';
import {ProductClient} from '@planet/client';
import {startService, type Service} from '@planet/service';
import {at, volumeContext} from '../fixtures/slice/digging.ts';
import {OPENED, OPENING, PLANET_DATA, WIDENING} from '../service/digging.ts';

const running: Service[] = [];
function start(): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 64, planetData: PLANET_DATA}, {holdMs: 50});
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

async function createWorld(service: Service): Promise<WorldResponse> {
  const response = await fetch(`${service.url}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
  });
  return (await response.json()) as WorldResponse;
}

async function connected(service: Service): Promise<{client: ProductClient; world: WorldResponse}> {
  const world = await createWorld(service);
  const client = new ProductClient({baseUrl: service.url, worldId: world.worldId});
  await client.connect();
  return {client, world};
}

const PATCH: ProductRef & {type: 'patch'} = {type: 'patch', id: OPENED, channels: ['height', 'material']};

function dig(
  worldId: string,
  editId: string,
  predecessor: EditRequest['predecessor'] = {kind: 'revision', revision: {epoch: 0, sequence: 0}},
  operation: DigOperation = predecessor.kind === 'edit' ? WIDENING : OPENING,
): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor,
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation,
  };
}

/** A product response the client can be pointed at, to prove it refuses a bad one. */
function productResponse(bytes: Uint8Array, headers: Record<string, string>): Response {
  return new Response(new Uint8Array(bytes), {status: 200, headers: {'content-type': 'application/octet-stream', ...headers}});
}

describe('fetching products', () => {
  test('a product is only handed over when its bytes hash to what the service reported', async () => {
    const service = start();
    const {client, world} = await connected(service);

    const result = await client.getProduct(PATCH);
    expect(result.key).toBe(formatProductKey(planetKey(world.planetId, PATCH)));
    expect(result.source).toBe('generated');
    expect(result.contentHash).toBe(contentHash(result.bytes));
    expect(result.product.type).toBe('patch');
    expect(decodeProduct(result.bytes).type).toBe('patch');
  });

  test('without an index the client asks the service every time', async () => {
    const service = start();
    const {client} = await connected(service);
    expect(client.indexLoaded).toBe(false);

    await client.getProduct(PATCH);
    const again = await client.getProduct(PATCH);
    // The service's own cache answers; the client does not serve an unedited product it cannot
    // vouch for, because a planet key is only right while the product is unedited.
    expect(again.source).toBe('service-cache');
    expect(client.fetchesFor(identityOf(PATCH))).toBe(2);
  });

  test('with an index loaded, a second fetch comes from the client cache and costs no round trip', async () => {
    const service = start();
    const {client} = await connected(service);
    const stream = client.openEvents();
    await Bun.sleep(50);
    expect(client.indexLoaded).toBe(true);

    await client.getProduct(PATCH);
    const again = await client.getProduct(PATCH);
    expect(again.source).toBe('client-cache');
    expect(again.timing.queueMs).toBe(0);
    expect(again.timing.generationMs).toBe(0);
    expect(again.timing.transferMs).toBe(0);

    const stats = client.stats();
    expect(stats.cacheHits).toBe(1);
    expect(stats.cacheMisses).toBe(1);
    expect(stats.cacheHitRate).toBe(0.5);
    expect(stats.cachedProducts).toBe(1);
    expect(stats.bytesResident).toBe(again.bytes.length);
    expect(stats.bytesReceived).toBe(again.bytes.length);
    expect(client.fetchesFor(identityOf(PATCH))).toBe(1);
    stream.close();
  });

  test('an index change drops what the client held for that product', async () => {
    const service = start();
    const {client, world} = await connected(service);
    const stream = client.openEvents();
    await Bun.sleep(50);
    await client.getProduct(PATCH);
    expect(client.stats().cachedProducts).toBe(1);

    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });
    await Bun.sleep(100);

    // The planet key is no longer the right key for this product, so it is gone from the cache.
    expect(client.stats().cachedProducts).toBe(0);
    expect(client.keyFor(PATCH)).toBe(formatProductKey(worldKey(world.worldId, PATCH, {epoch: 0, sequence: 1})));
    stream.close();
  });

  test.each([
    ['the edit the client last heard of', 2],
    ['an edit before that one', 1],
  ])('news of %s drops the older copies and keeps the current one', async (_label, sequence) => {
    const service = start();
    const {client, world} = await connected(service);
    await client.getProduct(PATCH);
    await service.worlds.submit(dig(world.worldId, 'edit-1'));
    await service.worlds.submit(dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'}));

    // The stream opens after both, so its snapshot is the first the client hears of either. The
    // client now holds the patch twice: from before the edits, and as they left it.
    const stream = client.openEvents();
    while (!client.indexLoaded) await Bun.sleep(1);
    const dug = await client.getProduct(PATCH);
    expect(client.stats().cachedProducts).toBe(2);

    client.applyIndexChanges([{kind: 'product', identity: identityOf(PATCH), revision: {epoch: 0, sequence}}]);
    expect(client.stats().cachedProducts).toBe(1);
    const again = await client.getProduct(PATCH);
    expect(again.key).toBe(dug.key);
    expect(again.source).toBe('client-cache');
    stream.close();
  });

  test('the timing is split into queue, generation, transfer and upload', async () => {
    const service = start();
    const world = await createWorld(service);
    // The service's figures are replaced by known ones and its answer is slowed down, so every part
    // has a value of its own: one that was lost, or taken for another, would show.
    const measured = async (...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
      const response = await fetch(input, init);
      if (!response.headers.has(HEADERS.serverTiming)) return response;
      await Bun.sleep(20);
      const headers = new Headers(response.headers);
      headers.set(HEADERS.serverTiming, formatServerTiming({queueMs: 1.5, generationMs: 4.25, transferMs: 0}));
      return new Response(response.body, {status: response.status, headers});
    };
    const client = new ProductClient({
      baseUrl: service.url,
      worldId: world.worldId,
      fetch: measured as unknown as typeof fetch,
    });
    await client.connect();
    const asked = performance.now();
    const result = await client.getProduct(PATCH);
    const waited = performance.now() - asked;

    expect(result.timing.queueMs).toBe(1.5);
    expect(result.timing.generationMs).toBe(4.25);
    // The rest of the round trip, which the sleep alone puts well above this.
    expect(result.timing.transferMs).toBeGreaterThan(10);
    expect(result.timing.uploadMs).toBe(0);
    expect(result.timing.totalMs).toBeCloseTo(
      result.timing.queueMs + result.timing.generationMs + result.timing.transferMs,
      6,
    );
    // The parts share one wait. A transfer that held the service's time as well would exceed it.
    expect(result.timing.totalMs).toBeLessThanOrEqual(waited);

    // An upload measured later belongs to the fetch that preceded it: one fetch, one timing.
    expect(client.recordUpload(result.key, 2.5)).toBe(true);
    const recorded = client.timings[client.timings.length - 1]!;
    expect(recorded.uploadMs).toBe(2.5);
    expect(recorded.totalMs).toBeCloseTo(result.timing.totalMs + 2.5, 6);
    expect(client.timings.length).toBe(1);

    // Every part reaches the summary the overlay is given.
    const {cold, warm} = client.stats();
    expect(cold.count).toBe(1);
    expect(cold.split.queue.p50Ms).toBe(1.5);
    expect(cold.split.generation.p50Ms).toBe(4.25);
    expect(cold.split.transfer.p50Ms).toBe(result.timing.transferMs);
    expect(cold.split.upload.p50Ms).toBe(2.5);
    expect(warm.count).toBe(0);
  });

  test('a stale key is asked again with the key the service says is current', async () => {
    const service = start();
    const {client, world} = await connected(service);
    await client.getProduct(PATCH);

    // An edit made outside this client: its index does not know yet.
    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });

    const result = await client.getProduct(PATCH);
    expect(result.key).toBe(formatProductKey(worldKey(world.worldId, PATCH, {epoch: 0, sequence: 1})));
    expect(client.revisionFor(identityOf(PATCH))).toEqual({epoch: 0, sequence: 1});
    expect(client.keyFor(PATCH)).toBe(result.key);
  });

  test('the index a stream delivers keeps the keys current', async () => {
    const service = start();
    const {client, world} = await connected(service);
    const messages: EventMessage[] = [];
    const stream = client.openEvents({onMessage: message => messages.push(message)});
    // Wait for the opening snapshot to be applied.
    await Bun.sleep(50);
    expect(messages[0]?.type).toBe('snapshot');

    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });
    await Bun.sleep(100);

    expect(messages.some(message => message.type === 'revision')).toBe(true);
    expect(client.worldRevision).toEqual({epoch: 0, sequence: 1});
    expect(client.keyFor(PATCH)).toBe(formatProductKey(worldKey(world.worldId, PATCH, {epoch: 0, sequence: 1})));
    expect(client.editedBricks.length).toBeGreaterThan(0);
    stream.close();
  });

  test('an edit posted through the client updates its index and caches what came back', async () => {
    const service = start();
    const {client} = await connected(service);

    const response = await client.postEdit({
      editId: 'edit-1',
      predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation: OPENING,
    });
    expect(response.outcome.status).toBe('applied');
    expect(client.worldRevision).toEqual({epoch: 0, sequence: 1});
    expect(response.rebuiltProducts.length).toBeGreaterThan(0);

    // The rebuilt product is already in the client cache, so asking again costs nothing.
    const result = await client.getProduct(PATCH);
    const rebuilt = response.rebuiltProducts.find(product => product.key === result.key);
    expect(rebuilt).toBeDefined();
    expect(result.source).toBe('client-cache');
    expect(result.contentHash).toBe(rebuilt!.contentHash);
    expect(client.stats().bytesSent).toBeGreaterThan(0);
  });

  test('an answer that arrives after a newer one does not take the client back', async () => {
    const service = start();
    const world = await createWorld(service);
    let release = (): void => {};
    const overtaken = new Promise<void>(resolve => {
      release = resolve;
    });
    // The first edit's answer is held back until the second's has been handled.
    const delayed = async (...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
      const response = await fetch(input, init);
      const sent = typeof init?.body === 'string' ? (JSON.parse(init.body) as {editId?: string}) : {};
      if (sent.editId === 'edit-1') await overtaken;
      return response;
    };
    const client = new ProductClient({
      baseUrl: service.url,
      worldId: world.worldId,
      fetch: delayed as unknown as typeof fetch,
    });
    await client.connect();

    // The first dig changes two bricks and the second one of them again.
    const first = client.postEdit({
      editId: 'edit-1',
      predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation: OPENING,
    });
    while (service.worlds.head(world.worldId).latestEditId !== 'edit-1') await Bun.sleep(1);
    const second = await client.postEdit({
      editId: 'edit-2',
      predecessor: {kind: 'edit', editId: 'edit-1'},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation: WIDENING,
    });
    release();
    const late = await first;
    expect(late.worldRevision).toEqual({epoch: 0, sequence: 1});

    // Both digs reach this patch, so the client must go on drawing the one that holds them both.
    const between = PATCH;
    const drawn = await client.getProduct(between);
    expect(drawn.key).toBe(formatProductKey(worldKey(world.worldId, between, {epoch: 0, sequence: 2})));
    expect(drawn.source).toBe('client-cache');
    expect(client.worldRevision).toEqual({epoch: 0, sequence: 2});
    expect(client.editedBricks.map(({revision}) => revision.sequence).sort()).toEqual([1, 2]);

    // The late answer still counts for what only its own dig changed.
    const again = new Set(second.indexChanges.flatMap(change => (change.kind === 'product' ? [identityText(change.identity)] : [])));
    const only = late.indexChanges.flatMap(change =>
      change.kind === 'product' && !again.has(identityText(change.identity)) ? [change.identity] : [],
    );
    expect(only.length).toBeGreaterThan(0);
    for (const identity of only) expect(client.revisionFor(identity)).toEqual({epoch: 0, sequence: 1});
    // And nothing is kept under a key the client would never ask for again.
    const current = [...second.rebuiltProducts, ...late.rebuiltProducts].filter(
      product => product.key === client.keyFor(parseProductKey(product.key)!.ref),
    );
    expect(client.stats().cachedProducts).toBe(current.length);

    // The stream is a connection of its own, so its notice of the first edit can be later still.
    client.applyEvent({
      type: 'revision',
      protocolVersion: PROTOCOL_VERSION,
      worldId: world.worldId,
      worldRevision: late.worldRevision,
      changes: late.indexChanges,
    });
    expect(client.worldRevision).toEqual({epoch: 0, sequence: 2});
    expect(client.keyFor(between)).toBe(drawn.key);
  });

  test.each([
    ['older', 1, 2],
    ['newer', 2, 1],
  ])('a stale-key answer %s than what the client heard meanwhile leaves it with the newer', async (_label, named, heard) => {
    const service = start();
    const world = await createWorld(service);
    let release = (): void => {};
    const overtaken = new Promise<void>(resolve => {
      release = resolve;
    });
    let refusals = 0;
    // The refusal of a stale key is held back until the client has heard of the other edit.
    const delayed = async (...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
      const response = await fetch(input, init);
      if (response.status === 409 && refusals++ === 0) await overtaken;
      return response;
    };
    const client = new ProductClient({
      baseUrl: service.url,
      worldId: world.worldId,
      fetch: delayed as unknown as typeof fetch,
    });
    await client.connect();
    const edits = [dig(world.worldId, 'edit-1'), dig(world.worldId, 'edit-2', {kind: 'edit', editId: 'edit-1'})];

    // The client asks for the patch as unedited, and is refused with the revision of the last edit.
    for (const edit of edits.slice(0, named)) await service.worlds.submit(edit);
    const asked = client.getProduct(PATCH);
    while (refusals === 0) await Bun.sleep(1);
    for (const edit of edits.slice(named)) await service.worlds.submit(edit);
    client.applyIndexChanges([{kind: 'product', identity: identityOf(PATCH), revision: {epoch: 0, sequence: heard}}]);
    release();

    const newest = {epoch: 0, sequence: 2};
    expect((await asked).key).toBe(formatProductKey(worldKey(world.worldId, PATCH, newest)));
    expect(client.revisionFor(identityOf(PATCH))).toEqual(newest);
  });

  test('the bricks natural cavities may open under a cell come from the service', async () => {
    const service = start();
    const {client} = await connected(service);
    const {planet} = volumeContext();
    const cell = cellAt(at(0.86, 45, 0), 14);
    const expected = cavityBricks(cellBounds(planet, cell), planet);
    expect(expected.length).toBeGreaterThan(0);
    expect((await client.cavityBricks(cell)).map(brickIdToString)).toEqual(expected.map(brickIdToString));
    expect(await client.cavityBricks(OPENED)).toEqual([]);
  });

  test('an aborted fetch rejects and leaves nothing half-cached', async () => {
    const service = start();
    const {client} = await connected(service);
    const controller = new AbortController();
    const pending = client.getProduct(PATCH, {signal: controller.signal});
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(client.stats().cachedProducts).toBe(0);
  });

  test('it refuses to key a product before it has connected', () => {
    const client = new ProductClient({baseUrl: 'http://127.0.0.1:1', worldId: 'world-1'});
    expect(() => client.keyFor(PATCH)).toThrow(/connected/);
  });
});

describe('what the client refuses', () => {
  /** A client whose fetch is replaced by one that answers with a chosen response. */
  function clientWith(response: (key: string) => Response): ProductClient {
    const fake = (input: RequestInfo | URL): Promise<Response> => {
      const url = new URL(String(input));
      const key = url.searchParams.get('key') ?? '';
      if (url.pathname === '/worlds/world-1') {
        return Promise.resolve(
          Response.json({
            protocolVersion: PROTOCOL_VERSION,
            worldId: 'world-1',
            planetId: 'a'.repeat(64),
            profile: 'dev',
            dev: true,
            generatorVersion: '0.1.0',
            seed: 'AQID',
            worldRevision: {epoch: 0, sequence: 0},
            latestEditId: null,
          }),
        );
      }
      return Promise.resolve(response(key));
    };
    // The platform fetch carries members this stand-in has no use for; only the call matters here.
    return new ProductClient({
      baseUrl: 'http://service.test',
      worldId: 'world-1',
      fetch: fake as unknown as typeof fetch,
    });
  }

  const bytes = encodeProduct(requestPatch(PATCH.id, PATCH.channels, volumeContext()));
  const key = formatProductKey(planetKey('a'.repeat(64), PATCH));

  test('bytes that do not hash to the reported hash', async () => {
    const client = clientWith(() => productResponse(bytes, {[HEADERS.productHash]: 'b'.repeat(64), [HEADERS.productKey]: key}));
    await client.connect();
    await expect(client.getProduct(PATCH)).rejects.toThrow(/hashes to/);
  });

  test('an answer for another key', async () => {
    const other = formatProductKey(planetKey('a'.repeat(64), {...PATCH, id: {face: 0, level: 1, x: 0, y: 0}}));
    const client = clientWith(() =>
      productResponse(bytes, {[HEADERS.productHash]: contentHash(bytes), [HEADERS.productKey]: other}),
    );
    await client.connect();
    await expect(client.getProduct(PATCH)).rejects.toThrow(/instead of/);
  });

  test('an answer carrying a different product', async () => {
    const client = clientWith(() =>
      productResponse(bytes, {[HEADERS.productHash]: contentHash(bytes), [HEADERS.productKey]: key}),
    );
    await client.connect();
    await expect(client.getProduct({...PATCH, channels: ['height']})).rejects.toThrow(/instead of/);
  });

  test('a stale answer the service will not resolve', async () => {
    const client = clientWith(() =>
      Response.json({protocolVersion: PROTOCOL_VERSION, error: 'stale', currentKey: 'not a key'}, {status: 409}),
    );
    await client.connect();
    await expect(client.getProduct(PATCH)).rejects.toThrow(/refused the key/);
  });
});
