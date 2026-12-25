// The edit queue against the real service, over a network that loses things.
//
// What each test ends with is the service's own log: every edit in it once, in the order it was
// made. The faults are put into the client's fetch, on either side of the service, so a lost
// request and a lost answer are different things here as they are on a real network.
import {afterEach, describe, expect, setDefaultTimeout, test} from 'bun:test';
import {EditQueue, editTransport, ProductClient, type EditTransport} from '@planet/client';
import {DEV_SEED} from '@planet/core';
import {EDIT_SCHEMA_VERSION, EDIT_SCHEMAS, type EditOperation} from '@planet/protocol';
import {DEVELOPMENT_CALLER, startService, type Service, type ServiceOptions} from '@planet/service';
import {MADE_UP_VERSION, readMadeUp, toMadeUp} from '../fixtures/edit-schema.ts';
import {deepBrick, PLANET_DATA, TOO_LARGE} from '../service/digging.ts';
import {Browser, digAt, digNumber, until, type Page} from './edit-queue-pages.ts';

// Generation is the slow part here, and a busy machine makes it slower still.
setDefaultTimeout(20_000);

type Fetch = (...args: Parameters<typeof fetch>) => Promise<Response>;

const cleanUp: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanUp.splice(0).reverse()) await step();
});

type Setting = {service: Service; worldId: string; browser: Browser};

function setting(options: ServiceOptions = {}): Setting {
  const config = {host: '127.0.0.1', port: 0, workers: 2, maxQueue: 64, planetData: PLANET_DATA};
  const service = startService(config, {holdMs: 15, ...options});
  const browser = new Browser();
  cleanUp.push(() => service.stop(), () => browser.close());
  return {service, worldId: service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id).worldId, browser};
}

/**
 * Opens a page on the world, as the application will: a client, a transport and a queue.
 *
 * An answer waits for the products it carries, which takes the service longer than this timeout.
 * So most edits are sent twice or more even over a good network, and their recorded outcome is
 * what settles them. A test that needs the whole answer waits longer.
 */
async function openPage(
  {service, worldId, browser}: Setting,
  network: Fetch,
  timeoutMs = 200,
): Promise<Page & {client: ProductClient}> {
  const client = new ProductClient({baseUrl: service.url, worldId});
  await client.connect();
  const send: EditTransport = editTransport({baseUrl: service.url, client, fetch: network as unknown as typeof fetch});
  const page = await browser.open({worldId, send, worldRevision: () => client.worldRevision, timeoutMs});
  return {...page, client};
}

/** The digs in the world, in the order the service applied them. */
const inWorld = ({service, worldId}: Setting): number[] =>
  service.worlds.state(worldId).edits.digs.map(digNumber);

const upTo = (count: number): number[] => Array.from({length: count}, (_, index) => index + 1);

const editIdOf = (init: Parameters<Fetch>[1]): string =>
  (JSON.parse(init?.body as string) as {editId: string}).editId;

/** An answer that never comes, on a connection that stays open until the client gives up. */
function silence(init: Parameters<Fetch>[1]): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });
}

describe('against the real service', () => {
  test('continuous digging over a bad network applies every edit once and in order', async () => {
    const world = setting();
    const attempts = new Map<string, number>();
    let inFlight = 0;
    let mostInFlight = 0;
    let faults = 0;
    // Each edit meets up to three faults, picked by its place, so a failure can be run again.
    const badNetwork: Fetch = async (input, init) => {
      const editId = editIdOf(init);
      const attempt = attempts.get(editId) ?? 0;
      attempts.set(editId, attempt + 1);
      const place = [...attempts.keys()].indexOf(editId);
      inFlight++;
      mostInFlight = Math.max(mostInFlight, inFlight);
      try {
        // Later edits often leave sooner, so they arrive out of order.
        await Bun.sleep((place * 7 + attempt * 3) % 11);
        const fault = attempt < 3 ? (place * 5 + attempt * 3) % 8 : 7;
        if (fault < 6) faults++;
        if (fault === 0) throw new TypeError('the request was lost');
        if (fault === 1) return new Response('bad gateway', {status: 502});
        const response = await fetch(input, init);
        if (fault === 2) throw new TypeError('the answer was lost');
        if (fault === 3) return new Response('gateway timeout', {status: 504});
        if (fault === 4) return new Response((await response.text()).slice(0, 40));
        if (fault === 5) return await silence(init);
        await Bun.sleep((place * 5) % 13);
        return response;
      } finally {
        inFlight--;
      }
    };
    const page = await openPage(world, badNetwork, 100);
    for (const n of upTo(40)) {
      await page.queue.enqueue(digAt(n));
      if (n % 3 === 0) await Bun.sleep(2);
    }
    await until(() => page.settled.length === 40, 'every outcome');

    expect(inWorld(world)).toEqual(upTo(40));
    expect(world.service.worlds.head(world.worldId).revision).toEqual({epoch: 0, sequence: 40});
    // Each outcome is the one of its own edit, however late or repeated the answer was.
    for (const entry of page.settled) {
      expect(entry).toMatchObject({status: 'applied', revision: {epoch: 0, sequence: digNumber(entry.operation)}});
    }
    expect(page.queue.unconfirmed).toEqual([]);
    expect(page.client.worldRevision).toEqual({epoch: 0, sequence: 40});
    expect(faults).toBeGreaterThan(40);
    expect(mostInFlight).toBeGreaterThan(1);
    expect(mostInFlight).toBeLessThanOrEqual(8);
  });

  test('a crash after storing and before sending loses nothing', async () => {
    const world = setting();
    const page = await openPage(world, (_input, init) => silence(init));
    for (const n of upTo(3)) await page.queue.enqueue(digAt(n));
    page.queue.close();
    expect(inWorld(world)).toEqual([]);

    const reloaded = await openPage(world, fetch);
    expect(reloaded.queue.unconfirmed.length).toBe(3);
    await until(() => reloaded.settled.length === 3, 'the outcomes');
    expect(inWorld(world)).toEqual([1, 2, 3]);
  });

  test('a crash after sending and before the answer sends the same ids again, applied once', async () => {
    const world = setting();
    const first: string[] = [];
    const page = await openPage(world, async (input, init) => {
      first.push(editIdOf(init));
      await fetch(input, init);
      return silence(init);
    });
    for (const n of upTo(3)) await page.queue.enqueue(digAt(n));
    await until(() => inWorld(world).length === 3, 'the service to apply them');
    page.queue.close();
    expect(page.settled).toEqual([]);

    const second: string[] = [];
    const reloaded = await openPage(world, (input, init) => {
      second.push(editIdOf(init));
      return fetch(input, init);
    });
    // Digging goes on at once, chained to edits whose fate this page does not know yet.
    await reloaded.queue.enqueue(digAt(4));
    await until(() => reloaded.settled.length === 4, 'the outcomes');
    expect([...new Set(second)].slice(0, 3)).toEqual([...new Set(first)]);
    expect(inWorld(world)).toEqual([1, 2, 3, 4]);
    expect(reloaded.settled.map(entry => entry.status === 'applied' && entry.revision.sequence).sort()).toEqual([1, 2, 3, 4]);
  });

  test('an unconfirmed edit survives a sign-in redirect', async () => {
    const world = setting();
    let session = false;
    const behindSignIn: Fetch = async (input, init) =>
      session ? fetch(input, init) : Response.json({error: 'sign in'}, {status: 401});
    const page = await openPage(world, behindSignIn);
    for (const n of upTo(10)) await page.queue.enqueue(digAt(n));
    await until(() => page.queue.state.kind === 'signed-out', 'the pause');

    // The redirect unloads the page. The user signs in elsewhere and comes back to a new one.
    page.queue.close();
    session = true;
    const back = await openPage(world, behindSignIn);
    await until(() => back.settled.length === 10, 'the outcomes');
    expect(inWorld(world)).toEqual(upTo(10));
  });

  test('a rejection takes the chain with it, and the next dig starts afresh', async () => {
    const world = setting();
    const page = await openPage(world, fetch);
    // Another device digs first, and this page has not heard.
    await world.service.worlds.submit({
      protocolVersion: '1',
      worldId: world.worldId,
      editId: 'elsewhere',
      predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
      schemaVersion: EDIT_SCHEMA_VERSION,
      operation: digAt(100),
    });
    for (const n of upTo(10)) await page.queue.enqueue(digAt(n));
    await until(() => page.settled.length === 10, 'the rejections');
    expect(page.settled.every(entry => entry.status === 'rejected')).toBe(true);

    await page.queue.enqueue(digAt(11));
    await until(() => page.settled.length === 11, 'the new edit');
    expect(page.settled[10]).toMatchObject({status: 'applied', revision: {epoch: 0, sequence: 2}});
    expect(inWorld(world)).toEqual([100, 11]);
  });

  test('two tabs digging at once, one of which dies, apply every edit once', async () => {
    const world = setting();
    const left = await openPage(world, fetch);
    const right = await openPage(world, fetch);
    const made: Promise<string>[] = [];
    for (const n of upTo(10)) {
      made.push(left.queue.enqueue(digAt(n)), right.queue.enqueue(digAt(n + 100)));
      await Bun.sleep(1);
    }
    const ids = await Promise.all(made);
    left.queue.close();
    await until(() => right.queue.unconfirmed.length === 0, 'the queue to empty');
    const applied = [...world.service.worlds.state(world.worldId).applied.keys()];
    expect(applied.length).toBe(20);
    expect(new Set(applied)).toEqual(new Set(ids));
    // Each tab's digs are in the order it made them.
    expect(inWorld(world).filter(n => n < 100)).toEqual(upTo(10));
    expect(inWorld(world).filter(n => n > 100)).toEqual(upTo(10).map(n => n + 100));
  });

  test('a dig that reaches too far is refused, and later digs go on', async () => {
    const world = setting();
    const page = await openPage(world, fetch);
    await page.queue.enqueue(TOO_LARGE);
    await until(() => page.settled.length === 1, 'the refusal');
    expect(page.settled[0]!.status).toBe('refused');
    await page.queue.enqueue(digAt(1));
    await until(() => page.settled.length === 2, 'the next edit');
    expect(inWorld(world)).toEqual([1]);
  });

  test.each([
    ['schemaVersion', 1],
    ['protocolVersion', '2'],
  ])('a deploy with another %s loses no dig, and one that was applied is reported as applied', async (field, unknown) => {
    const world = setting();
    let deployed = false;
    let requests = 0;
    let lost = false;
    const network: Fetch = async (input, init) => {
      requests++;
      const edit = JSON.parse(init?.body as string) as {operation: EditOperation};
      if (deployed) return fetch(input, {...init, body: JSON.stringify({...edit, [field]: unknown})});
      if (digNumber(edit.operation) === 1) {
        await fetch(input, init);
        lost = true;
      }
      throw new TypeError('no answer came');
    };
    // The answer is waited for, so that it is the version that decides and no timeout.
    const page = await openPage(world, network, 10_000);
    for (const n of upTo(3)) await page.queue.enqueue(digAt(n));
    await until(() => lost && requests >= 3, 'the first to be applied, and every answer lost');
    expect(inWorld(world)).toEqual([1]);
    expect(page.settled).toEqual([]);
    deployed = true;
    await until(() => page.queue.state.kind === 'out-of-date' && page.settled.length === 1, 'the pause and the outcome');
    expect(page.settled[0]).toMatchObject({status: 'applied', revision: {epoch: 0, sequence: 1}, operation: digAt(1)});
    expect(page.queue.unconfirmed.map(edit => digNumber(edit.operation))).toEqual([2, 3]);
    const asked = requests;
    await Bun.sleep(100);
    expect(requests).toBe(asked);

    // Loading the old page again asks once for each, and gives nothing up either.
    page.queue.close();
    const again = await openPage(world, network, 10_000);
    await until(() => again.queue.state.kind === 'out-of-date', 'the second pause');
    await Bun.sleep(100);
    expect(requests).toBe(asked + 2);
    expect(again.settled).toEqual([]);
    expect(again.queue.unconfirmed.length).toBe(2);

    // A page the service understands goes on, with the old one still open.
    const fresh = await openPage(world, fetch);
    await until(() => fresh.settled.length === 2, 'the outcomes');
    expect(fresh.settled.every(({status}) => status === 'applied')).toBe(true);
    expect(inWorld(world)).toEqual([1, 2, 3]);
  });

  test('an outcome in another protocol, which this page cannot read, leaves the edit to a page that can', async () => {
    const world = setting();
    let requests = 0;
    const page = await openPage(world, async (input, init) => {
      requests++;
      const response = await fetch(input, init);
      return Response.json({...((await response.json()) as object), protocolVersion: '2'});
    }, 10_000);
    await page.queue.enqueue(digAt(1));
    await until(() => page.queue.state.kind === 'out-of-date', 'the pause');
    await Bun.sleep(100);
    expect(requests).toBe(1);
    expect(page.queue.unconfirmed.length).toBe(1);

    const fresh = await openPage(world, fetch);
    await until(() => fresh.settled.length === 1, 'the outcome');
    expect(fresh.settled[0]).toMatchObject({status: 'applied', revision: {epoch: 0, sequence: 1}});
    expect(inWorld(world)).toEqual([1]);
  });

  test('an edit stored under an older schema is applied as today’s, for a service that still accepts it', async () => {
    const world = setting({editSchemas: new Map([...EDIT_SCHEMAS, [MADE_UP_VERSION, readMadeUp]])});
    // What a page of the older version left in the browser.
    await world.browser.storage.update('ada', world.worldId, () => ({
      result: undefined,
      put: [{
        userId: 'ada',
        worldId: world.worldId,
        editId: 'old',
        position: 1,
        predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
        schemaVersion: MADE_UP_VERSION,
        operation: toMadeUp(digAt(1)) as EditOperation,
        createdAt: Date.now(),
      }],
    }));
    const page = await openPage(world, fetch, 10_000);
    await page.queue.enqueue(digAt(2));
    await until(() => page.settled.length === 2, 'the outcomes');
    expect(page.settled.map(({status}) => status)).toEqual(['applied', 'applied']);
    const {edits, applied} = world.service.worlds.state(world.worldId);
    expect(edits.digs).toEqual([digAt(1), digAt(2)]);
    expect([...applied.values()].map(({schemaVersion}) => schemaVersion)).toEqual([MADE_UP_VERSION, EDIT_SCHEMA_VERSION]);
  });

  test('every request carries the header another site cannot send, and the client learns from the answer', async () => {
    const world = setting();
    const headers: (string | null)[] = [];
    const page = await openPage(world, async (input, init) => {
      headers.push(new Headers(init?.headers).get('x-planet-request'));
      return headers.length === 1 ? new Response(null, {status: 502}) : fetch(input, init);
    }, 10_000);
    await page.queue.enqueue(digAt(0));
    await until(() => page.settled.length === 1, 'the outcome');
    expect(headers).toEqual(['1', '1']);
    expect(page.client.editedBricks.map(entry => entry.brick)).toEqual([deepBrick(0)]);
    expect(page.client.stats().cachedProducts).toBeGreaterThan(0);
    expect(page.client.stats().bytesSent).toBeGreaterThan(0);
  });

  test('a queue cannot be opened without its storage', async () => {
    const world = setting();
    const broken = {update: () => Promise.reject(new Error('no storage')), list: () => Promise.resolve([])};
    const {tabs} = world.browser;
    const opening = EditQueue.open({
      userId: 'ada',
      worldId: world.worldId,
      storage: broken,
      tabs,
      send: () => Promise.reject(new Error('unused')),
      worldRevision: () => ({epoch: 0, sequence: 0}),
      onSettled: () => {},
    });
    await expect(opening).rejects.toThrow('no storage');
  });
});
