// A second user against every endpoint, deleted worlds, and requests from other sites.
import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import {ProductClient} from '@planet/client';
import {formatProductKey, HEADERS, worldKey, type WorldResponse} from '@planet/protocol';
import {OPENED, TOO_LARGE} from '../service/digging.ts';
import {ALICE, BOB, dig, patchKey, Setup, streamEnd, visible, type Browser, type RequestOptions} from './harness.ts';

let setup: Setup;
let alice: Browser;
let bob: Browser;
beforeEach(async () => {
  setup = new Setup();
  [alice, bob] = await Promise.all([setup.member(ALICE), setup.member(BOB)]);
});
afterEach(() => setup.stop());

/** Every request that names a world, made about this one. */
function aboutWorld(world: WorldResponse): [string, string, RequestOptions][] {
  const {worldId} = world;
  const headers = {[HEADERS.worldId]: worldId};
  const edited = formatProductKey(
    worldKey(
      worldId,
      {type: 'patch', id: OPENED, channels: ['height', 'material']},
      {epoch: 0, sequence: 1},
    ),
  );
  return [
    ['describe', `/worlds/${worldId}`, {}],
    ['export', `/worlds/${worldId}/export`, {}],
    ['an unedited product', `/products?key=${encodeURIComponent(patchKey(world))}`, {headers}],
    ['an edited product', `/products?key=${encodeURIComponent(edited)}`, {headers}],
    ['a product at a revision', `/products?key=${encodeURIComponent(edited)}`, {
      headers: {...headers, [HEADERS.minWorldRevision]: '0.9'},
    }],
    ['edit', '/edits', {method: 'POST', body: dig(worldId, 'edit-2', 'edit-1')}],
    ['resent edit', '/edits', {method: 'POST', body: dig(worldId)}],
    ['an edit too large', '/edits', {
      method: 'POST',
      body: {...dig(worldId), operation: TOO_LARGE},
    }],
    ['an edit too long', '/edits', {method: 'POST', body: {...dig(worldId), note: 'x'.repeat(20_000)}}],
    ['an edit of no known kind', '/edits', {method: 'POST', body: {...dig(worldId), operation: {kind: 'fill'}}}],
    ['an edit of another schema', '/edits', {method: 'POST', body: {...dig(worldId), schemaVersion: 3}}],
    ['a new edit of another schema', '/edits', {method: 'POST', body: {...dig(worldId, 'edit-2'), schemaVersion: 3}}],
    ['an edit of another protocol', '/edits', {method: 'POST', body: {...dig(worldId), protocolVersion: '2'}}],
    ['stream', `/events?worldId=${worldId}`, {}],
    ['stream with a bad area', `/events?worldId=${worldId}&area=nonsense`, {}],
    ['cavities', `/worlds/${worldId}/cavities?cell=0.12.0.0`, {}],
    ['cavities of no cell', `/worlds/${worldId}/cavities?cell=nonsense`, {}],
    ['delete', `/worlds/${worldId}`, {method: 'DELETE'}],
  ];
}

/** The world with its edit applied and its products in the service's cache. */
async function warmWorld(owner: Browser): Promise<WorldResponse> {
  const world = await owner.createWorld();
  const [, , unedited, editedProduct] = aboutWorld(world);
  expect((await owner.request(unedited![1], unedited![2])).status).toBe(200);
  expect((await owner.request('/edits', {method: 'POST', body: dig(world.worldId)})).status).toBe(200);
  expect((await owner.request(editedProduct![1], editedProduct![2])).status).toBe(200);
  return world;
}

/** That each request gets exactly what it gets about a world that never existed. */
async function expectNotFoundEverywhere(browser: Browser, world: WorldResponse): Promise<void> {
  const real = aboutWorld(world);
  const missing = aboutWorld({...world, worldId: crypto.randomUUID()});
  for (const [index, [name, path, options]] of real.entries()) {
    const answer = await visible(await browser.request(path, options));
    const control = await visible(await browser.request(missing[index]![1], missing[index]![2]));
    expect({name, ...answer}).toEqual({name, ...control});
    expect(answer.status).toBe(404);
    expect(answer.headers).toContainEqual(['cache-control', 'private, no-store']);
    expect(JSON.stringify(answer)).not.toContain(world.worldId);
    expect(JSON.stringify(answer)).not.toContain(world.planetId);
  }
}

describe('another user’s world', () => {
  test('answers every request exactly as a missing world does', async () => {
    const world = await warmWorld(alice);
    await expectNotFoundEverywhere(bob, world);

    // Nothing Bob tried had an effect.
    const now = (await (await alice.request(`/worlds/${world.worldId}`)).json()) as WorldResponse;
    expect(now.worldRevision).toEqual({epoch: 0, sequence: 1});
  });

  test('keeps its edited products from a world with the same seed and revision', async () => {
    const [hers, his] = await Promise.all([alice.createWorld(), bob.createWorld()]);
    expect(his.planetId).toBe(hers.planetId);
    for (const [browser, world] of [[alice, hers], [bob, his]] as const) {
      expect((await browser.request('/edits', {method: 'POST', body: dig(world.worldId)})).status).toBe(200);
    }
    const [, , , edited] = aboutWorld(hers);
    // Bob names his own world, which he may use, and Alice's product key.
    const response = await bob.request(edited![1], {headers: {[HEADERS.worldId]: his.worldId}});
    expect(response.status).toBe(400);
  });
});

describe('a deleted world', () => {
  test('answers its owner and everyone else exactly as a missing world does', async () => {
    const world = await warmWorld(alice);
    const response = await alice.request(`/worlds/${world.worldId}`, {method: 'DELETE'});
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    await expectNotFoundEverywhere(alice, world);
    await expectNotFoundEverywhere(bob, world);
  });

  test('still counts towards the owner’s total', async () => {
    const id = (await alice.userId())!;
    const world = await alice.createWorld();
    await alice.createWorld();
    expect(setup.service.worldTotal(id)).toBe(2);
    await alice.request(`/worlds/${world.worldId}`, {method: 'DELETE'});
    expect(setup.service.worldTotal(id)).toBe(2);
    expect(setup.service.worlds.size).toBe(1);
    expect(setup.service.worldTotal((await bob.userId())!)).toBe(0);
  });

  test('closes its streams, and only its own', async () => {
    const [world, other] = [await alice.createWorld(), await alice.createWorld()];
    const [stream, kept] = await Promise.all(
      [world, other].map(({worldId}) => alice.request(`/events?worldId=${worldId}`)),
    );
    await alice.request(`/worlds/${world.worldId}`, {method: 'DELETE'});
    await streamEnd(stream!);
    expect(setup.service.hub.listenersFor(world.worldId)).toBe(0);
    expect(setup.service.hub.listenersFor(other.worldId)).toBe(1);
    await kept!.body!.cancel();
  });

  test('refuses an edit that was waiting for its predecessor', async () => {
    await setup.stop();
    setup = new Setup({holdMs: 10_000});
    alice = await setup.member(ALICE);
    const {worldId} = await alice.createWorld();
    const held = alice.request('/edits', {method: 'POST', body: dig(worldId, 'edit-2', 'edit-1')});
    while (setup.service.worlds.state(worldId).waiting.length === 0) await Bun.sleep(1);
    await alice.request(`/worlds/${worldId}`, {method: 'DELETE'});
    expect((await held).status).toBe(404);
  });

  test('does not hand over a product that was being generated', async () => {
    const world = await alice.createWorld();
    const {products} = setup.service;
    const fetchProduct = products.fetch.bind(products);
    const [started, deleted] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    products.fetch = async (...args) => {
      started.resolve();
      await deleted.promise;
      return fetchProduct(...args);
    };
    const [, , product] = aboutWorld(world);
    const response = alice.request(product![1], product![2]);
    await started.promise;
    await alice.request(`/worlds/${world.worldId}`, {method: 'DELETE'});
    deleted.resolve();
    expect((await response).status).toBe(404);
  });
});

describe('a request from another site', () => {
  test('is refused when it would change something, whatever cookies come with it', async () => {
    const world = await alice.createWorld();
    const changes: [string, RequestOptions][] = [
      ['/worlds', {method: 'POST', body: {}}],
      ['/edits', {method: 'POST', body: dig(world.worldId)}],
      ['/jobs', {method: 'POST', body: {kind: 'placeholder.checksum'}}],
      [`/worlds/${world.worldId}`, {method: 'DELETE'}],
      ['/auth/login', {method: 'POST'}],
      ['/auth/logout', {method: 'POST'}],
      ['/auth/link', {method: 'POST'}],
      ['/auth/link/confirm', {method: 'POST'}],
      ['/auth/logins/remove', {method: 'POST'}],
    ];
    const wrong: Record<string, string>[] = [
      {origin: 'https://evil.example'},
      {origin: 'null'},
      {origin: 'http://play.example.test'},
      {origin: 'https://play.example.test.evil.example'},
      {origin: ''},
      {'x-planet-request': '0'},
      {'x-planet-request': ''},
    ];
    for (const [path, options] of changes) {
      for (const headers of wrong) {
        const response = await alice.request(path, {...options, headers});
        expect([path, headers, response.status]).toEqual([path, headers, 403]);
      }
    }
    expect(await alice.userId()).not.toBeNull();
    expect((await alice.request(`/worlds/${world.worldId}`)).status).toBe(200);
  });

  test('is told apart from the client’s own edits, which carry the header', async () => {
    const world = await alice.createWorld();
    // The browser adds the cookie and the Origin; only the client can have added the header.
    const asBrowser = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      headers.set('cookie', [...alice.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
      if (init?.method === 'POST') headers.set('origin', 'https://play.example.test');
      return fetch(input, {...init, headers});
    };
    const client = new ProductClient({
      baseUrl: setup.service.url,
      worldId: world.worldId,
      fetch: asBrowser as typeof fetch,
    });
    await client.connect();
    const {editId, predecessor, schemaVersion, operation} = dig(world.worldId);
    const response = await client.postEdit({editId, predecessor, schemaVersion, operation});
    expect(response.outcome.status).toBe('applied');
  });

  test('is given no permission to read anything', async () => {
    const response = await alice.request('/auth/session', {headers: {origin: 'https://evil.example'}});
    expect([...response.headers.keys()].filter(name => name.startsWith('access-control-'))).toEqual([]);
  });
});
