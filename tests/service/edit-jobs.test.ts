// Edits while they are being worked out: in order within a world, and in nobody else's way.
//
// Working out an edit can take most of a second, so it runs in the worker pool. Most tests here hold
// that job back by hand, so that what they show does not depend on how fast the machine is.
import {afterEach, describe, expect, test} from 'bun:test';
import {DEV_SEED, type DigOperation} from '@planet/core';
import {EDIT_SCHEMA_VERSION, HEADERS, INITIAL_REVISION, PROTOCOL_VERSION, type EditRequest, type EditResponse} from '@planet/protocol';
import {
  DEVELOPMENT_CALLER,
  startService,
  UnknownWorldError,
  WorldStore,
  type ApplyOperation,
  type EditJob,
  type JobOutcome,
  type Service,
} from '@planet/service';
import {tunnelDigs} from '../fixtures/slice/digging.ts';
import {applyHere, deepDig, largestDig, OPENING, PLANET_DATA} from './digging.ts';

const running: Service[] = [];
function start(holdMs = 40, workers = 3): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers, maxQueue: 64, planetData: PLANET_DATA}, {holdMs});
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

const createWorld = (service: Service): string =>
  service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id).worldId;

/** The nth edit of a world, chained to the one before. */
function edit(worldId: string, n: number, operation: DigOperation = deepDig(n)): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId: `edit-${n}`,
    predecessor: n === 1 ? {kind: 'revision', revision: INITIAL_REVISION} : {kind: 'edit', editId: `edit-${n - 1}`},
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation,
  };
}

async function post(service: Service, request: EditRequest): Promise<{status: number; body: EditResponse}> {
  const response = await fetch(`${service.url}/edits`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(request),
  });
  return {status: response.status, body: (await response.json()) as EditResponse};
}

async function until(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('it did not happen');
    await Bun.sleep(1);
  }
}

type Held = {readonly job: EditJob; go(outcome?: JobOutcome): void};

/** Holds back the edit jobs that a test picks. */
function holdEdits(service: Service, pick: (job: EditJob) => boolean = () => true): Held[] {
  const held: Held[] = [];
  const run = service.pool.run.bind(service.pool);
  service.pool.run = async (job, options) => {
    if (job.kind !== 'edit' || !pick(job)) return run(job, options);
    const {promise, resolve} = Promise.withResolvers<JobOutcome | undefined>();
    held.push({job, go: resolve});
    return (await promise) ?? run(job, options);
  };
  return held;
}

const same = (a: DigOperation, b: DigOperation): boolean => JSON.stringify(a) === JSON.stringify(b);

describe('a slow edit', () => {
  test('delays neither another world’s edit, nor products, nor /health', async () => {
    const service = start();
    const [slow, other] = [createWorld(service), createWorld(service)];
    const held = holdEdits(service, job => same(job.operation, OPENING));
    const waiting = post(service, edit(slow, 1, OPENING));
    await until(() => held.length === 1);

    const answers = await Promise.all([post(service, edit(other, 1)), post(service, edit(other, 2)), fetch(`${service.url}/health`)]);
    expect(answers.map(({status}) => status)).toEqual([200, 200, 200]);
    // The answer held the products it made anew.
    expect((answers[0] as {body: EditResponse}).body.rebuiltProducts.length).toBe(27);
    expect(service.worlds.head(other).revision.sequence).toBe(2);
    expect(service.worlds.head(slow).revision.sequence).toBe(0);

    held[0]!.go();
    expect((await waiting).body.outcome.status).toBe('applied');
  });

  test('is worked out off the thread that answers, joining two cavities of the slice', async () => {
    const before = start();
    const worldId = createWorld(before);
    const digs = tunnelDigs('Joining shaft');
    for (const [index, operation] of digs.slice(0, 21).entries()) await before.worlds.submit(edit(worldId, index + 1, operation));

    // The 22nd breaks into the flooded cavity, whose whole space is then counted: most of a second for
    // workers that have not seen the place.
    const service = start();
    service.worlds.restore(before.worlds.state(worldId));
    let [stall, last] = [0, performance.now()];
    const ticks = setInterval(() => {
      const now = performance.now();
      stall = Math.max(stall, now - last);
      last = now;
    }, 1);
    const started = performance.now();
    const {applied} = await service.worlds.submit(edit(worldId, 22, digs[21]!));
    const took = performance.now() - started;
    clearInterval(ticks);
    expect(applied!.fluidBricks.length).toBeGreaterThan(0);
    // This thread, which is the one that answers, went on all the while.
    expect(took).toBeGreaterThan(200);
    expect(stall).toBeLessThan(took / 3);
  }, 20_000);

  test('keeps those of its own world waiting: one at a time, in the order of the chain', async () => {
    // They wait far longer than an edit is held for a missing predecessor.
    const service = start(10);
    const worldId = createWorld(service);
    const held = holdEdits(service);
    // Sent backwards, and one of them twice.
    const chain = [4, 3, 2, 1, 3].map(n => service.worlds.submit(edit(worldId, n)));
    await until(() => held.length === 1);
    await Bun.sleep(40);
    for (let n = 1; n <= 4; n++) {
      await until(() => held.length === n);
      await Bun.sleep(5);
      expect(held.length).toBe(n);
      expect(held[n - 1]!.job.operation).toEqual(deepDig(n));
      // Each is worked out in the world as the one before left it.
      expect(held[n - 1]!.job.edits.digs).toEqual(Array.from({length: n - 1}, (_, index) => deepDig(index + 1)));
      held[n - 1]!.go();
    }
    const results = await Promise.all(chain);
    expect(results.map(({outcome}) => outcome.status === 'applied' && outcome.revision.sequence)).toEqual([4, 3, 2, 1, 3]);
    expect(service.worlds.state(worldId).edits.digs.length).toBe(4);
  });

  test('does not make others wait whose predecessor is not coming', async () => {
    const service = start(20);
    const worldId = createWorld(service);
    const held = holdEdits(service);
    const first = service.worlds.submit(edit(worldId, 1));
    const orphan = await service.worlds.submit({...edit(worldId, 9), predecessor: {kind: 'edit', editId: 'never-sent'}});
    expect(orphan.outcome.status).toBe('retry');
    const ring = {...edit(worldId, 8), predecessor: {kind: 'edit', editId: 'edit-8'} as const};
    expect((await service.worlds.submit(ring)).outcome.status).toBe('retry');
    held[0]!.go();
    expect((await first).outcome.status).toBe('applied');
  });

  test('in a world that is deleted meanwhile does not bring it back', async () => {
    const service = start();
    const worldId = createWorld(service);
    const held = holdEdits(service);
    const changes: string[] = [];
    service.worlds.onChange(change => changes.push(change.worldId));
    const [first, second] = [post(service, edit(worldId, 1)), post(service, edit(worldId, 2))];
    await until(() => held.length === 1 && service.worlds.state(worldId).waiting.length === 1);

    const deleted = await fetch(`${service.url}/worlds/${worldId}`, {
      method: 'DELETE',
      headers: {[HEADERS.request]: '1'},
    });
    expect(deleted.status).toBe(204);
    // Both are answered at once, not when the job ends.
    expect((await Promise.all([first, second])).map(({status}) => status)).toEqual([404, 404]);

    held[0]!.go();
    await until(() => service.pool.busy === 0);
    await Bun.sleep(10);
    expect(service.worlds.find(worldId)).toBeUndefined();
    expect(() => service.worlds.head(worldId)).toThrow(UnknownWorldError);
    expect((await fetch(`${service.url}/worlds/${worldId}`)).status).toBe(404);
    expect(held.length).toBe(1);
    expect(changes).toEqual([]);
  });

  test('is answered with a retry when the service stops', async () => {
    const service = start();
    const worldId = createWorld(service);
    const held = holdEdits(service);
    const waiting = service.worlds.submit(edit(worldId, 1));
    await until(() => held.length === 1);
    service.worlds.close();
    expect((await waiting).outcome.status).toBe('retry');
    held[0]!.go();
  });
});

describe('an edit the core does not apply', () => {
  test('because of the world it is in is a recorded rejection, and takes its chain with it', async () => {
    const service = start(1_000);
    const worldId = createWorld(service);
    const held = holdEdits(service);
    const chain = [1, 2, 3].map(n => post(service, edit(worldId, n)));
    await until(() => held.length === 1);
    const reason = 'this would join more open space than one body may have';
    held[0]!.go({ok: true, kind: 'refused', reason});
    const answers = await Promise.all(chain);
    expect(answers.map(({status}) => status)).toEqual([200, 200, 200]);
    expect(answers[0]!.body.outcome).toEqual({status: 'rejected', reason});
    expect(answers[1]!.body.outcome).toEqual({status: 'rejected', reason: 'predecessor edit-1 was rejected'});
    expect(answers[2]!.body.outcome).toEqual({status: 'rejected', reason: 'predecessor edit-2 was rejected'});

    // It is recorded: a retry gets the same answer, and nothing is worked out for it.
    expect((await post(service, edit(worldId, 1))).body.outcome).toEqual({status: 'rejected', reason});
    expect(held.length).toBe(1);
    expect(service.worlds.head(worldId)).toEqual({revision: INITIAL_REVISION, latestEditId: null});
  });

  test('because the job failed leaves nothing behind, and can be sent again', async () => {
    let failures = 1;
    const here = applyHere();
    const apply: ApplyOperation = (...args) => (failures-- > 0 ? Promise.reject(new Error('the worker died')) : here(...args));
    const store = new WorldStore(apply, 20);
    const {worldId} = store.createWorld(DEV_SEED, 'dev', 'owner');
    await expect(store.submit(edit(worldId, 1))).rejects.toThrow('the worker died');
    expect(store.state(worldId).outcomes.size).toBe(0);
    expect((await store.submit(edit(worldId, 1))).outcome.status).toBe('applied');
  });
});

test('digging every 100 ms, with up to eight in flight, is never throttled', async () => {
  // The limits as they are, on the real clock, and digs as large as they can be.
  const service = start(250, 4);
  const worldId = createWorld(service);
  const answers: Promise<{status: number; body: EditResponse}>[] = [];
  let inFlight = 0;
  for (let n = 1; n <= 40; n++) {
    const due = performance.now() + 100;
    while (inFlight >= 8) await Bun.sleep(1);
    inFlight++;
    answers.push(post(service, edit(worldId, n, largestDig(n))).finally(() => inFlight--));
    // The first eight at once, as after a pause of the network.
    if (n > 8) await Bun.sleep(Math.max(0, due - performance.now()));
  }
  const all = await Promise.all(answers);
  expect(all.map(({status}) => status)).toEqual(Array(40).fill(200));
  expect(all.map(({body}) => body.outcome.status)).toEqual(Array(40).fill('applied'));
  // Everything each one changed came with its answer.
  expect(all.every(({body}) => body.rebuiltProducts.length === 64)).toBe(true);
}, 30_000);
