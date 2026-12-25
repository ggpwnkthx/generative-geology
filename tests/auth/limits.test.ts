// Several users at once against a real service: what one uses up is theirs alone, and nothing leaks.
import {afterEach, describe, expect, test} from 'bun:test';
import {contentHash, DEV_SEED, type DigOperation} from '@planet/core';
import {
  formatProductKey,
  HEADERS,
  planetKey,
  PROTOCOL_VERSION,
  type EditRequest,
  type EditResponse,
  type WorldResponse,
} from '@planet/protocol';
import {BRICK_RECORD_BYTES, CancelledError, type Limits, type ServiceConfig, type WorkerPool} from '@planet/service';
import {deepBrick, deepDig, OPENING, TOO_LARGE} from '../service/digging.ts';
import {ALICE, ALICE_DISCORD, BOB, dig, patchKey, Setup, visible, type Browser} from './harness.ts';

const setups: Setup[] = [];
afterEach(async () => {
  await Promise.all(setups.splice(0).map(setup => setup.stop()));
});

class TestClock {
  ms = 0;
  readonly read = (): number => this.ms;
}

type Users = {setup: Setup; clock: TestClock; alice: Browser; bob: Browser};

async function start(limits: Partial<Limits> = {}, config: Partial<ServiceConfig> = {}): Promise<Users> {
  const clock = new TestClock();
  const setup = new Setup({limitsClock: clock.read}, {workers: 2, limits, ...config});
  setups.push(setup);
  const [alice, bob] = await Promise.all([setup.member(ALICE), setup.member(BOB)]);
  return {setup, clock, alice, bob};
}

/**
 * Holds every product job back until the test finishes it, and counts them. Edits are applied as ever.
 *
 * An edit rebuilds dozens of products. Where a test is not about them, the gate is told to pretend:
 * it answers with a byte in place of each.
 */
class Gate {
  readonly waiting: ReturnType<typeof Promise.withResolvers<void>>[] = [];
  started = 0;
  failing = false;
  #open = false;

  constructor(pool: WorkerPool, {pretend = false} = {}) {
    const run = pool.run.bind(pool);
    pool.run = async (job, options = {}) => {
      if (job.kind === 'edit') return run(job, options);
      this.started++;
      if (!this.#open) {
        const held = Promise.withResolvers<void>();
        this.waiting.push(held);
        options.signal?.addEventListener('abort', () => held.reject(new CancelledError()), {once: true});
        await held.promise;
      }
      if (this.failing) return {ok: false, error: 'the job failed'};
      if (!pretend) return run(job, options);
      const bytes = new Uint8Array(1);
      return {ok: true, kind: 'product', value: {packed: Bun.gzipSync(bytes), contentHash: contentHash(bytes)}, used: []};
    };
  }

  finishOne(): void {
    this.waiting.shift()!.resolve();
  }

  open(): void {
    this.#open = true;
    for (const held of this.waiting.splice(0)) held.resolve();
  }
}

/** Asks for an unedited brick far from everything, so that each `i` is a product of its own. */
function brick(browser: Browser, world: WorldResponse, i: number, signal?: AbortSignal): Promise<Response> {
  const key = formatProductKey(
    planetKey(world.planetId, {type: 'brick', id: deepBrick(1_000 + i), channels: ['material', 'density']}),
  );
  const path = `/products?key=${encodeURIComponent(key)}`;
  const headers = {[HEADERS.worldId]: world.worldId};
  if (signal === undefined) return browser.request(path, {headers});
  const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  return fetch(`${setups[0]!.service.url}${path}`, {headers: {...headers, cookie}, signal});
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 2_000; i++) {
    if (condition()) return;
    await Bun.sleep(1);
  }
  throw new Error('it did not happen');
}

const edit = (browser: Browser, body: EditRequest): Promise<Response> => browser.request('/edits', {method: 'POST', body});
const statuses = (responses: Response[]): number[] => responses.map(({status}) => status).sort();
const NOTHING_OPEN = {jobs: 0, waiting: 0, edits: 0, worldCreations: 0};

/** That this is a 429 a client can act on. */
function expectRefused(response: Response, retryAfterSeconds?: number): void {
  expect(response.status).toBe(429);
  expect(Number(response.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  if (retryAfterSeconds !== undefined) expect(response.headers.get('retry-after')).toBe(String(retryAfterSeconds));
  expect(response.headers.get('cache-control')).toBe('private, no-store');
}

describe('a flood of requests', () => {
  test('is refused for its sender only, and says nothing about the world it names', async () => {
    const {alice, bob, clock} = await start({requestBurst: 20, requestsPerSecond: 1});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    const flood = await Promise.all(Array.from({length: 60}, () => alice.request(`/worlds/${hers.worldId}`)));
    expect(statuses(flood)).toEqual([...Array(19).fill(200), ...Array(41).fill(429)]);
    expectRefused(flood.find(({status}) => status === 429)!, 1);

    const answers = [];
    for (const worldId of [hers.worldId, his.worldId, crypto.randomUUID()]) {
      answers.push(await visible(await alice.request(`/worlds/${worldId}`)));
      answers.push(await visible(await alice.request('/edits', {method: 'POST', body: dig(worldId)})));
    }
    for (const answer of answers) expect(answer).toEqual(answers[0]!);
    expect(answers[0]!.status).toBe(429);

    const others = await Promise.all(Array.from({length: 19}, () => bob.request(`/worlds/${his.worldId}`)));
    expect(statuses(others)).toEqual(Array(19).fill(200));

    clock.ms += 1_000;
    expect((await alice.request(`/worlds/${hers.worldId}`)).status).toBe(200);
  });

  test('over someone else’s world is not found until it is refused', async () => {
    const {alice, bob} = await start({egressBurstBytes: 1, egressBytesPerHour: 1});
    const world = await alice.createWorld();
    await alice.request(`/products?key=${encodeURIComponent(patchKey(world))}`, {headers: {[HEADERS.worldId]: world.worldId}});
    // Alice has used up her budget. Bob, asking about her world, does not learn that.
    expectRefused(await brick(alice, world, 1));
    expect((await brick(bob, world, 1)).status).toBe(404);
  });
});

describe('generation jobs', () => {
  test('of one user run up to the cap, wait up to the bound, and leave room for another’s', async () => {
    const {setup, alice, bob} = await start({concurrentJobs: 2, queuedRequests: 3});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    const id = (await alice.userId())!;
    const gate = new Gate(setup.service.pool);
    const flood = Array.from({length: 12}, (_, i) => brick(alice, hers, i));
    const refused = Promise.all(flood).then(all => all.filter(({status}) => status === 429));
    await until(() => setup.service.limits.open(id).waiting === 3);
    expect(setup.service.limits.open(id)).toEqual({jobs: 2, waiting: 3, edits: 0, worldCreations: 0});
    expect(gate.started).toBe(2);

    const others = brick(bob, his, 100);
    await until(() => gate.started === 3);
    gate.waiting.pop()!.resolve();
    expect((await others).status).toBe(200);

    gate.open();
    expect(statuses(await Promise.all(flood))).toEqual([...Array(5).fill(200), ...Array(7).fill(429)]);
    for (const response of await refused) expectRefused(response, 1);
    expect(setup.service.limits.open(id)).toEqual(NOTHING_OPEN);
  });

  test('that are shared take a slot of each user, until that user has left', async () => {
    const {setup, alice, bob} = await start({concurrentJobs: 1});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    const [aliceId, bobId] = [(await alice.userId())!, (await bob.userId())!];
    const {limits} = setup.service;
    const gate = new Gate(setup.service.pool);
    const controller = new AbortController();
    const aborted = [brick(alice, hers, 1, controller.signal), brick(alice, hers, 1, controller.signal)];
    for (const request of aborted) request.catch(() => undefined);
    const kept = brick(bob, his, 1);
    await until(() => limits.open(aliceId).waiting === 1 && limits.open(bobId).jobs === 1);
    expect(limits.open(aliceId).jobs).toBe(1);
    expect(gate.started).toBe(1);

    controller.abort();
    await until(() => limits.open(aliceId).jobs === 0);
    expect(limits.open(aliceId)).toEqual(NOTHING_OPEN);
    expect(limits.open(bobId).jobs).toBe(1);
    // Her slot is free for another job while the shared one goes on for Bob.
    const next = brick(alice, hers, 2);
    await until(() => gate.started === 2);
    gate.open();
    expect(statuses(await Promise.all([kept, next]))).toEqual([200, 200]);
    expect(limits.open(bobId)).toEqual(NOTHING_OPEN);
  });

  test('are not needed for a cached product, which costs egress like any other', async () => {
    const {setup, alice} = await start({concurrentJobs: 1, queuedRequests: 1, egressBurstBytes: 1_000_000_000});
    const world = await alice.createWorld();
    const id = (await alice.userId())!;
    const sent: number[] = [];
    const count = setup.service.limits.sent.bind(setup.service.limits);
    setup.service.limits.sent = (userId, bytes) => {
      if (userId === id) sent.push(bytes);
      count(userId, bytes);
    };
    const first = await brick(alice, world, 1);
    expect(first.headers.get(HEADERS.productSource)).toBe('generated');
    const gate = new Gate(setup.service.pool);
    const busy = [brick(alice, world, 2), brick(alice, world, 3)];
    await until(() => setup.service.limits.open(id).waiting === 1);
    expectRefused(await brick(alice, world, 4));

    const cached = await brick(alice, world, 1);
    expect(cached.headers.get(HEADERS.productSource)).toBe('service-cache');
    // What is sent is what is counted, and that is compressed.
    expect(cached.headers.get('content-encoding')).toBe('gzip');
    const {byteLength} = await cached.arrayBuffer();
    expect(sent.length).toBe(2);
    expect(sent[1]).toBe(sent[0]!);
    expect(sent[0]).toBeGreaterThan(50);
    expect(sent[0]).toBeLessThan(byteLength / 10);
    gate.open();
    await Promise.all(busy);
  });

  test('give their slots back when they fail, are aborted or lose their session', async () => {
    const {setup, alice} = await start({concurrentJobs: 2, queuedRequests: 4});
    const world = await alice.createWorld();
    const id = (await alice.userId())!;
    const {limits, signIn} = setup.service;
    const gate = new Gate(setup.service.pool);
    const quiet = console.error;

    // Four requests: two with a slot, two waiting for one.
    const ask = async (from: number, signal?: AbortSignal): Promise<Promise<Response>[]> => {
      const requests = [0, 1, 2, 3].map(i => brick(alice, world, from + i, signal));
      for (const request of requests) request.catch(() => undefined);
      await until(() => limits.open(id).jobs === 2 && limits.open(id).waiting === 2);
      return requests;
    };

    const controller = new AbortController();
    await ask(0, controller.signal);
    controller.abort();
    await until(() => limits.open(id).jobs === 0);
    expect(limits.open(id)).toEqual(NOTHING_OPEN);
    gate.waiting.length = 0;

    const failed = await ask(10);
    gate.failing = true;
    console.error = () => undefined;
    try {
      while (limits.open(id).jobs > 0) {
        if (gate.waiting.length > 0) gate.finishOne();
        await Bun.sleep(1);
      }
      expect(statuses(await Promise.all(failed))).toEqual([500, 500, 500, 500]);
    } finally {
      console.error = quiet;
    }
    expect(limits.open(id)).toEqual(NOTHING_OPEN);
    gate.failing = false;

    const cut = await ask(20);
    signIn!.sessions.endAll(id);
    expect(statuses(await Promise.all(cut))).toEqual([401, 401, 401, 401]);
    expect(limits.open(id)).toEqual(NOTHING_OPEN);

    // As good as new.
    gate.open();
    await alice.signIn(ALICE);
    expect(statuses(await Promise.all([30, 31, 32, 33, 34, 35].map(i => brick(alice, world, i))))).toEqual(Array(6).fill(200));
  });

  test('of the skeleton take slots too', async () => {
    const {setup, alice} = await start({concurrentJobs: 1, queuedRequests: 1});
    const id = (await alice.userId())!;
    const gate = new Gate(setup.service.pool);
    const submit = (): Promise<Response> => alice.request('/jobs', {method: 'POST', body: {kind: 'placeholder.checksum', samples: 1}});
    const jobs = [submit(), submit()];
    await until(() => setup.service.limits.open(id).waiting === 1);
    expectRefused(await submit());
    gate.open();
    expect(statuses(await Promise.all(jobs))).toEqual([200, 200]);
    expect(setup.service.limits.open(id)).toEqual(NOTHING_OPEN);
  });

  test('are never started for nobody, who is not remembered either', async () => {
    const {setup, alice} = await start();
    const world = await alice.createWorld();
    const gate = new Gate(setup.service.pool);
    const users = setup.service.limits.size;
    const nobody = setup.browser();
    for (let i = 0; i < 50; i++) expect((await brick(nobody, world, i)).status).toBe(401);
    expect(gate.started).toBe(0);
    expect(setup.service.limits.size).toBe(users);
  });
});

describe('an edit', () => {
  /** That refusing it left no trace: it applies later under the same id. */
  async function expectAppliesNow(browser: Browser, body: EditRequest, sequence = 1): Promise<EditResponse> {
    const response = await edit(browser, body);
    expect(response.status).toBe(200);
    const answer = (await response.json()) as EditResponse;
    expect(answer.outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence}});
    return answer;
  }

  test('that can never be applied is refused for good, before anything is generated', async () => {
    const {setup, alice} = await start();
    const {worldId} = await alice.createWorld();
    const gate = new Gate(setup.service.pool);
    const of = (operation: DigOperation): EditRequest => ({...dig(worldId), operation});
    expect((await edit(alice, of(TOO_LARGE))).status).toBe(400);
    const offTheLattice = {...deepDig(), centre: {x: 1e9, y: 0, z: 0}};
    expect((await edit(alice, of(offTheLattice))).status).toBe(400);
    const large = await alice.request('/edits', {method: 'POST', body: JSON.stringify(dig(worldId)) + ' '.repeat(16 * 1024)});
    expect(large.status).toBe(413);
    expect(setup.service.worlds.state(worldId).outcomes.size).toBe(0);
    expect(gate.started).toBe(0);
    gate.open();
    await expectAppliesNow(alice, of(OPENING));
  });

  test('beyond those awaiting an answer is refused, and applies later under the same id', async () => {
    const {setup, alice, bob} = await start({editsInFlight: 2});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    const gate = new Gate(setup.service.pool, {pretend: true});
    const answered = edit(alice, dig(hers.worldId, 'edit-1'));
    await until(() => gate.started > 0);
    const second = edit(alice, dig(hers.worldId, 'edit-2', 'edit-1'));
    await until(() => setup.service.worlds.state(hers.worldId).outcomes.size === 2);
    expectRefused(await edit(alice, dig(hers.worldId, 'edit-3', 'edit-2')), 1);
    expect(setup.service.worlds.state(hers.worldId).outcomes.has('edit-3')).toBe(false);

    const others = edit(bob, dig(his.worldId));
    await until(() => setup.service.worlds.state(his.worldId).outcomes.size === 1);
    gate.open();
    expect(statuses(await Promise.all([answered, second, others]))).toEqual([200, 200, 200]);
    await expectAppliesNow(alice, dig(hers.worldId, 'edit-3', 'edit-2'), 3);
    expect(setup.service.limits.open((await alice.userId())!)).toEqual(NOTHING_OPEN);
  });

  test('that is decided is answered in full even when the user’s jobs are all taken', async () => {
    const {setup, alice} = await start({concurrentJobs: 1, queuedRequests: 1});
    const world = await alice.createWorld();
    const id = (await alice.userId())!;
    const gate = new Gate(setup.service.pool);
    const products = [brick(alice, world, 1), brick(alice, world, 2)];
    await until(() => setup.service.limits.open(id).waiting === 1);
    expectRefused(await brick(alice, world, 3));
    const answer = expectAppliesNow(alice, dig(world.worldId));
    // More than may wait otherwise: its own products are let in all the same.
    await until(() => setup.service.limits.open(id).waiting > 2);
    gate.open();
    // Everything it gave a new key: 12 patches, and the 36 bricks in and around the two it dug.
    const {rebuiltProducts, indexChanges} = await answer;
    expect(rebuiltProducts.length).toBe(48);
    expect(indexChanges.filter(({kind}) => kind === 'product').length).toBe(48);
    expect(statuses(await Promise.all(products))).toEqual([200, 200]);
  });

  test('that changes too much at once is refused until there is time for it, but its answer is not', async () => {
    const {setup, alice, bob, clock} = await start({editWorkBurst: 3, editWorkPerSecond: 1});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    new Gate(setup.service.pool, {pretend: true}).open();
    // The dig changes two bricks.
    await expectAppliesNow(alice, dig(hers.worldId));
    expectRefused(await edit(alice, dig(hers.worldId, 'edit-2', 'edit-1')), 1);
    expect((await edit(alice, dig(hers.worldId))).status).toBe(200);
    await expectAppliesNow(bob, dig(his.worldId));
    clock.ms += 1_000;
    await expectAppliesNow(alice, dig(hers.worldId, 'edit-2', 'edit-1'), 2);
  });

  test('that finds no room is refused until a world is deleted, but one stored already is answered', async () => {
    const {setup, alice, bob} = await start({storedBytes: 5_000});
    const [hers, full, his] = [await alice.createWorld(), await alice.createWorld(), await bob.createWorld()];
    const id = (await alice.userId())!;
    const {storedBytes} = setup.service;
    new Gate(setup.service.pool, {pretend: true}).open();
    const seeds = 2 * new TextEncoder().encode(DEV_SEED).length;
    expect(storedBytes.of(id)).toBe(seeds);

    await expectAppliesNow(alice, dig(full.worldId));
    const size = JSON.stringify(dig(full.worldId)).length;
    // The dig changes two bricks, lets water into one of them and opens 12 patches.
    const records = 15 * BRICK_RECORD_BYTES;
    expect(storedBytes.of(id)).toBe(seeds + size + records);
    // Neither a resent edit nor one that is not decided takes any room.
    await edit(alice, dig(full.worldId));
    await edit(alice, dig(full.worldId, 'edit-9', 'edit-8'));
    expect(storedBytes.of(id)).toBe(seeds + size + records);
    // A rejected one does, because its answer is kept.
    await edit(alice, dig(full.worldId, 'edit-r'));
    expect(storedBytes.of(id)).toBeGreaterThan(seeds + size + records);

    let last = 'edit-1';
    for (let i = 2; storedBytes.of(id) + size <= 5_000; last = `edit-${i++}`) {
      await expectAppliesNow(alice, dig(full.worldId, `edit-${i}`, last), i);
    }
    expectRefused(await edit(alice, dig(hers.worldId)), 3_600);
    expect((await edit(alice, dig(full.worldId))).status).toBe(200);
    await expectAppliesNow(bob, dig(his.worldId));
    await alice.request(`/worlds/${full.worldId}`, {method: 'DELETE'});
    await expectAppliesNow(alice, dig(hers.worldId));
  });
});

describe('the egress budget', () => {
  test('stops products, edits and streams of whoever used it up, until it has come back', async () => {
    // 3,600 bytes an hour is one a second.
    const {setup, alice, bob, clock} = await start({egressBurstBytes: 50, egressBytesPerHour: 3_600});
    const [hers, his] = [await alice.createWorld(), await bob.createWorld()];
    let sent = 0;
    const count = setup.service.limits.sent.bind(setup.service.limits);
    setup.service.limits.sent = (userId, bytes) => {
      sent += bytes;
      count(userId, bytes);
    };
    await brick(alice, hers, 1);
    expect(sent).toBeGreaterThan(50);
    const owed = sent - 50;

    expectRefused(await brick(alice, hers, 1), owed + 1);
    expectRefused(await edit(alice, dig(hers.worldId)), owed + 1);
    expectRefused(await alice.request(`/events?worldId=${hers.worldId}`), owed + 1);
    expect(setup.service.worlds.state(hers.worldId).outcomes.size).toBe(0);
    expect(setup.service.hub.listenersFor(hers.worldId)).toBe(0);
    // Leaving is always possible.
    expect((await alice.request(`/worlds/${hers.worldId}`)).status).toBe(200);
    expect((await brick(bob, his, 1)).status).toBe(200);

    clock.ms += (owed + 1) * 1_000;
    expect((await edit(alice, dig(hers.worldId))).status).toBe(200);
    // The answer to the edit counts as well.
    expectRefused(await brick(alice, hers, 1));
    // What became of an edit is told all the same.
    expect((await edit(alice, dig(hers.worldId))).status).toBe(200);
    expectRefused(await edit(alice, dig(hers.worldId, 'edit-2', 'edit-1')));
  });

  test('is charged for what a stream carries, which does not close it', async () => {
    const {setup, alice} = await start({egressBurstBytes: 1, egressBytesPerHour: 1});
    const world = await alice.createWorld();
    const stream = await alice.request(`/events?worldId=${world.worldId}`);
    expect(stream.status).toBe(200);
    expectRefused(await brick(alice, world, 1));
    expect(setup.service.hub.listenersFor(world.worldId)).toBe(1);
    await stream.body!.cancel();
  });
});

describe('worlds', () => {
  const create = (browser: Browser): Promise<Response> =>
    browser.request('/worlds', {method: 'POST', body: {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}});

  test('are five for each user, deleted ones included', async () => {
    const {setup, alice, bob} = await start();
    const flood = await Promise.all(Array.from({length: 9}, () => create(alice)));
    expect(statuses(flood)).toEqual([...Array(5).fill(201), ...Array(4).fill(429)]);
    const {worldId} = (await flood.find(({status}) => status === 201)!.json()) as WorldResponse;
    expect((await alice.request(`/worlds/${worldId}`, {method: 'DELETE'})).status).toBe(204);
    expectRefused(await create(alice), 3_600);
    expect(setup.service.worldTotal((await alice.userId())!)).toBe(5);
    expect((await create(bob)).status).toBe(201);
  });

  test('of a merged account over the cap are all kept, and no more can be created', async () => {
    const {setup, alice} = await start();
    const other = await setup.member(ALICE_DISCORD);
    new Gate(setup.service.pool, {pretend: true}).open();
    const worlds = [];
    for (const browser of [alice, alice, alice, alice, other, other, other]) worlds.push(await browser.createWorld());
    await alice.comeBack(await alice.leaveFor(ALICE_DISCORD, '/auth/link'));
    const {action, offer} = (await (await alice.request('/auth/link')).json()) as {action: string; offer: string};
    expect(action).toBe('merge');
    expect((await alice.request('/auth/link/confirm', {method: 'POST', body: {action, offer}})).status).toBe(200);

    expect(setup.service.worldTotal((await alice.userId())!)).toBe(7);
    for (const {worldId} of worlds) {
      expect((await alice.request(`/worlds/${worldId}`)).status).toBe(200);
      expect((await edit(alice, dig(worldId))).status).toBe(200);
    }
    expectRefused(await create(alice));
  });

  test('are created one at a time for each user', async () => {
    const {setup, alice, bob} = await start();
    const {worlds} = setup.service;
    const createWorld = worlds.createWorld.bind(worlds);
    // Creating one is immediate until sprint 14 generates its history. Until then the test makes it slow.
    const slow = Promise.withResolvers<void>();
    let creating = 0;
    worlds.createWorld = ((...args: Parameters<typeof createWorld>) => {
      creating++;
      return slow.promise.then(() => createWorld(...args));
    }) as unknown as typeof createWorld;
    const first = create(alice);
    await until(() => creating === 1);
    expectRefused(await create(alice), 1);
    const others = create(bob);
    await until(() => creating === 2);
    slow.resolve();
    expect(statuses(await Promise.all([first, others]))).toEqual([201, 201]);
    expect((await create(alice)).status).toBe(201);
  });

  test('are not counted for the development user, whose viewer creates one each time it loads', async () => {
    const {setup} = await start();
    const {startService} = await import('@planet/service');
    const local = startService({host: '127.0.0.1', port: 0, workers: 1, maxQueue: 2});
    try {
      expect(local.limits.limits).toEqual({...setup.service.limits.limits, worlds: Number.POSITIVE_INFINITY});
    } finally {
      await local.stop();
    }
  });
});

describe('a flood of sign-ins', () => {
  const from = (address: string): {headers: Record<string, string>} => ({headers: {'x-forwarded-for': address}});

  test('is refused for its address, and ends nobody else’s sign-in', async () => {
    const setup = new Setup({limitsClock: () => 0}, {proxyAddresses: ['127.0.0.1']});
    setups.push(setup);
    const code = setup.invitation();
    const alice = setup.browser();
    const started = await alice.request('/auth/login', {...from('203.0.113.7'), method: 'POST', body: {invitation: code}});
    const {redirect} = (await started.json()) as {redirect: string};

    // One customer's /64, with a new address each time, by both ways in.
    const flood = await Promise.all(
      Array.from({length: 60}, (_, i) =>
        setup.browser().request('/auth/login', {...from(`2001:db8:1:2::${i.toString(16)}`), method: i % 2 === 0 ? 'GET' : 'POST'}),
      ),
    );
    expect(flood.filter(({status}) => status === 429).length).toBe(40);
    expectRefused(flood.find(({status}) => status === 429)!, 6);
    // What the client itself claims to have been forwarded for does not matter.
    const claimed = {headers: {'x-forwarded-for': '198.51.100.1, 2001:db8:1:2::ffff'}};
    expectRefused(await setup.browser().request('/auth/login', claimed));

    expect((await setup.browser().request('/auth/login', from('2001:db8:1:3::1'))).status).toBe(303);
    expect((await alice.comeBack(setup.issuer.authorize(redirect, ALICE))).status).toBe(303);
    expect(await alice.userId()).not.toBeNull();
  });

  test('counts links too, which start an attempt as well', async () => {
    const setup = new Setup({limitsClock: () => 0}, {limits: {loginBurst: 2}});
    setups.push(setup);
    const alice = await setup.member(ALICE);
    const link = (): Promise<Response> => alice.request('/auth/link', {method: 'POST', body: {}});
    expect((await link()).status).toBe(200);
    expectRefused(await link());
  });
});

describe('the health check', () => {
  test('tells nobody how much the service is used', async () => {
    const {setup, alice} = await start({}, {proxyAddresses: ['127.0.0.1']});
    await alice.createWorld();
    const health = async (browser: Browser, address: string): Promise<unknown> =>
      (await browser.request('/health', {headers: {'x-forwarded-for': address}})).json();
    const bare = {status: 'ok', protocolVersion: PROTOCOL_VERSION};
    // Not even to a caller that seems to be on this machine.
    for (const address of ['203.0.113.7', '127.0.0.1']) expect(await health(setup.browser(), address)).toEqual(bare);
    // The viewer reads these two.
    expect(await health(alice, '203.0.113.7')).toEqual({...bare, workers: {size: 2}, debug: {allowed: false}});
  });
});
