// The product endpoint: by key, with the index deciding what the key should be.
import {afterEach, describe, expect, test} from 'bun:test';
import {contentHash, decodeProduct, DEV_SEED, encodeProduct} from '@planet/core';
import {
  formatProductKey,
  HEADERS,
  parseProductKey,
  planetKey,
  PROTOCOL_VERSION,
  worldKey,
  type ProductRef,
  type WorldResponse,
} from '@planet/protocol';
import {generatePlaceholderProduct, startService, type Service} from '@planet/service';

const running: Service[] = [];
function start(): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 8});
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

const PATCH: ProductRef = {type: 'patch', id: {face: 0, level: 0, x: 0, y: 0}, channels: ['height', 'material']};
const BRICK: ProductRef = {
  type: 'brick',
  id: {level: 0, i: 0, j: 0, k: 0},
  channels: ['material', 'density', 'fluid'],
};

function get(service: Service, key: string, worldId: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {
    headers: {[HEADERS.worldId]: worldId, ...headers},
  });
}

describe('fetching a product', () => {
  test('answers with canonical bytes whose hash is the one it reports', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, PATCH));
    const response = await get(service, key, world.worldId);
    expect(response.status).toBe(200);

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(response.headers.get(HEADERS.productHash)).toBe(contentHash(bytes));
    expect(response.headers.get(HEADERS.productKey)).toBe(key);
    expect(response.headers.get(HEADERS.productSource)).toBe('generated');
    expect(response.headers.get(HEADERS.profile)).toBe('dev');
    expect(response.headers.get(HEADERS.planetId)).toBe(world.planetId);
    expect(response.headers.get(HEADERS.worldRevision)).toBe('0.0');
    expect(response.headers.get(HEADERS.protocolVersion)).toBe(PROTOCOL_VERSION);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get(HEADERS.serverTiming)).toMatch(/queue;dur=/);

    const product = decodeProduct(bytes);
    expect(product.type).toBe('patch');
    if (product.type !== 'patch') return;
    expect(product.id).toEqual(PATCH.id);
    expect(product.channels).toEqual(['height', 'material']);
    expect(product.quads).toBe(64);
    expect(product.height?.length).toBe(65 * 65);
    expect([...encodeProduct(product)]).toEqual([...bytes]);
  });

  test('the bytes are what the placeholder generator produces for that reference', async () => {
    const service = start();
    const world = await createWorld(service);
    const response = await get(service, formatProductKey(planetKey(world.planetId, BRICK)), world.worldId);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const state = service.worlds.state(world.worldId);
    const expected = encodeProduct(
      generatePlaceholderProduct({
        ref: BRICK,
        seed: state.world.descriptor.seed,
        generatorVersion: state.world.descriptor.generatorVersion,
        parameters: state.world.descriptor.parameters,
        edits: {digs: [], fluids: []},
      }),
    );
    expect([...bytes]).toEqual([...expected]);
  });

  test('a second fetch of the same key is served from the cache, with the same bytes', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, PATCH));
    const first = new Uint8Array(await (await get(service, key, world.worldId)).arrayBuffer());
    const second = await get(service, key, world.worldId);
    expect(second.headers.get(HEADERS.productSource)).toBe('service-cache');
    expect([...new Uint8Array(await second.arrayBuffer())]).toEqual([...first]);
    expect(service.products.cache.size).toBe(1);
  });

  test('two worlds on one planet share an unedited product', async () => {
    const service = start();
    const first = await createWorld(service);
    const second = await createWorld(service);
    const key = formatProductKey(planetKey(first.planetId, PATCH));
    const a = new Uint8Array(await (await get(service, key, first.worldId)).arrayBuffer());
    const b = new Uint8Array(await (await get(service, key, second.worldId)).arrayBuffer());
    expect([...b]).toEqual([...a]);
  });

  test('identical requests share one job', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, BRICK));

    let jobs = 0;
    const original = service.pool.run.bind(service.pool);
    service.pool.run = (job, options) => {
      jobs++;
      return original(job, options);
    };

    const [a, b] = await Promise.all([get(service, key, world.worldId), get(service, key, world.worldId)]);
    expect(jobs).toBe(1);
    expect(a.headers.get(HEADERS.productHash)).toBe(b.headers.get(HEADERS.productHash));
  });

  test('an aborted request is refused, and the key still answers afterwards', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, BRICK));

    const controller = new AbortController();
    const aborted = fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
      signal: controller.signal,
    });
    // Long enough for the service to have started the job, short enough that a brick is still
    // generating: the point is that dropping the last interest cancels it.
    await Bun.sleep(5);
    controller.abort();
    await expect(aborted).rejects.toThrow();

    const afterwards = await get(service, key, world.worldId);
    expect(afterwards.status).toBe(200);
  });

  test('refuses a request it cannot read', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, PATCH));

    expect((await fetch(`${service.url}/products`)).status).toBe(400);
    expect((await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`)).status).toBe(400);
    expect((await get(service, 'not a key', world.worldId)).status).toBe(400);
    expect((await get(service, key, 'nope')).status).toBe(404);
    expect((await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {method: 'POST'})).status).toBe(405);

    const otherPlanet = formatProductKey(planetKey('b'.repeat(64), PATCH));
    const wrongPlanet = await get(service, otherPlanet, world.worldId);
    expect(wrongPlanet.status).toBe(400);
    expect((await wrongPlanet.json()).error).toMatch(/different planet/);

    const otherWorld = formatProductKey(worldKey('another-world', PATCH, {epoch: 0, sequence: 1}));
    expect((await get(service, otherWorld, world.worldId)).status).toBe(400);
  });

  test('refuses a product this sprint cannot place', async () => {
    const service = start();
    const world = await createWorld(service);
    const onAnotherFace: ProductRef = {type: 'patch', id: {face: 3, level: 0, x: 0, y: 0}, channels: ['height']};
    const tooDeep: ProductRef = {type: 'patch', id: {face: 0, level: 9, x: 0, y: 0}, channels: ['height']};
    const offTheGrid: ProductRef = {type: 'patch', id: {face: 0, level: 1, x: 5, y: 0}, channels: ['height']};
    const otherLevel: ProductRef = {type: 'brick', id: {level: 1, i: 0, j: 0, k: 0}, channels: ['density']};

    for (const [ref, pattern] of [
      [onAnotherFace, /face 0 only/],
      [tooDeep, /levels 0 to 2/],
      [offTheGrid, /coordinates in \[0, 1\]/],
      [otherLevel, /one brick lattice level/],
    ] as const) {
      const response = await get(service, formatProductKey(planetKey(world.planetId, ref)), world.worldId);
      expect(response.status).toBe(400);
      expect((await response.json()).error).toMatch(pattern);
    }
  });

  test('a key that names an edited product at the wrong revision gets the current one instead', async () => {
    const service = start();
    const world = await createWorld(service);
    const planetScoped = formatProductKey(planetKey(world.planetId, PATCH));
    const before = await get(service, planetScoped, world.worldId);
    expect(before.status).toBe(200);
    const hashBefore = before.headers.get(HEADERS.productHash);

    const edit = await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        worldId: world.worldId,
        editId: 'edit-1',
        predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
        schemaVersion: 1,
        operation: {kind: 'dig', brick: {level: 0, i: 0, j: 0, k: 0}, reach: 1},
      }),
    });
    expect(edit.status).toBe(200);

    const stale = await get(service, planetScoped, world.worldId);
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as {currentKey: string; productRevision: {epoch: number; sequence: number}};
    expect(body.productRevision).toEqual({epoch: 0, sequence: 1});
    expect(body.currentKey).toBe(formatProductKey(worldKey(world.worldId, PATCH, {epoch: 0, sequence: 1})));
    expect(stale.headers.get(HEADERS.productKey)).toBe(body.currentKey);

    const fresh = await get(service, body.currentKey, world.worldId);
    expect(fresh.status).toBe(200);
    // A product whose revision changed has different bytes: the dig reached what it reads.
    expect(fresh.headers.get(HEADERS.productHash)).not.toBe(hashBefore);
  });

  test('a key at a revision the world has not reached is refused with the head', async () => {
    const service = start();
    const world = await createWorld(service);
    const key = formatProductKey(planetKey(world.planetId, PATCH));

    const ahead = await get(service, key, world.worldId, {[HEADERS.minWorldRevision]: '0.1'});
    expect(ahead.status).toBe(409);
    expect((await ahead.json()).worldRevision).toEqual({epoch: 0, sequence: 0});
    expect(ahead.headers.get(HEADERS.worldRevision)).toBe('0.0');

    expect((await get(service, key, world.worldId, {[HEADERS.minWorldRevision]: '0.0'})).status).toBe(200);
    expect((await get(service, key, world.worldId, {[HEADERS.minWorldRevision]: 'zero'})).status).toBe(400);
  });

  test('every key it accepts parses back to the product it served', async () => {
    const service = start();
    const world = await createWorld(service);
    for (const ref of [PATCH, BRICK]) {
      const key = formatProductKey(planetKey(world.planetId, ref));
      const response = await get(service, key, world.worldId);
      expect(response.status).toBe(200);
      const parsed = parseProductKey(response.headers.get(HEADERS.productKey) ?? '');
      expect(parsed).toEqual({scope: 'planet', planetId: world.planetId, ref});
    }
  });
});
