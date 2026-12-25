// A world that is saved, forgotten and loaded again is the same world. And a file that is not what
// this service wrote is refused, whole.
import {afterAll, afterEach, beforeAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DEV_SEED, type DigOperation} from '@planet/core';
import {
  EDIT_SCHEMA_VERSION,
  formatProductKey,
  HEADERS,
  INITIAL_REVISION,
  planetKey,
  PROTOCOL_VERSION,
  refOf,
  type EditRequest,
} from '@planet/protocol';
import {DEVELOPMENT_CALLER, indexFor, startService, WorldFileError, type Service, type WorldState} from '@planet/service';
import {tunnelDigs} from '../fixtures/slice/digging.ts';
import {deepDig, OPENED, OPENING, PLANET_DATA, TOO_LARGE, WIDENING} from '../service/digging.ts';

const folder = mkdtempSync(join(tmpdir(), 'worlds-'));
afterAll(() => rmSync(folder, {recursive: true, force: true}));

const running: Service[] = [];
function start(worldFile: string, planetData: string | undefined = PLANET_DATA): Service {
  const service = startService(
    {
      host: '127.0.0.1',
      port: 0,
      workers: 4,
      maxQueue: 256,
      // `hashes` asks for everything at once.
      limits: {queuedRequests: 1_000},
      worldFile,
      ...(planetData === '' ? {} : {planetData}),
    },
    {holdMs: 20},
  );
  running.push(service);
  return service;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

async function stop(service: Service): Promise<void> {
  running.splice(running.indexOf(service), 1);
  await service.stop();
}

const OWNER = DEVELOPMENT_CALLER.user.id;
const createWorld = (service: Service, owner = OWNER): string => service.worlds.createWorld(DEV_SEED, 'dev', owner).worldId;

/** The next edit of a world. */
function next({world, head}: WorldState, operation: DigOperation): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId: world.worldId,
    editId: `edit-${head.revision.sequence + 1}`,
    predecessor: {kind: 'revision', revision: head.revision},
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation,
  };
}

async function digAll(service: Service, worldId: string, digs: readonly DigOperation[]): Promise<void> {
  const state = service.worlds.state(worldId);
  for (const operation of digs) {
    expect((await service.worlds.submit(next(state, operation))).outcome.status).toBe('applied');
  }
}

const post = (service: Service, request: EditRequest): Promise<Response> =>
  fetch(`${service.url}/edits`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(request)});
const remove = (service: Service, worldId: string): Promise<Response> =>
  fetch(`${service.url}/worlds/${worldId}`, {method: 'DELETE', headers: {[HEADERS.request]: '1'}});

/** The hash of every product an edit changed, by the key it is served under, and where they came from. */
async function hashes(service: Service, worldId: string): Promise<{byKey: Record<string, string>; sources: Set<string>}> {
  const state = service.worlds.state(worldId);
  const sources = new Set<string>();
  const refs = [...state.products.values()].map(({identity, revision}) => ({
    ref: refOf(identity, identity.type === 'patch' ? ['height', 'material'] : ['material', 'density', 'fluid']),
    revision,
  }));
  const entries = await Promise.all(
    refs.map(async ({ref, revision}) => {
      const key = formatProductKey(service.products.keyFor(state, ref, revision));
      const response = await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {headers: {[HEADERS.worldId]: worldId}});
      expect(response.status).toBe(200);
      sources.add(response.headers.get(HEADERS.productSource)!);
      return [key, response.headers.get(HEADERS.productHash)!] as const;
    }),
  );
  return {byKey: Object.fromEntries(entries), sources};
}

describe('a restart', () => {
  test('gives back the same world with the same hashes, the tunnel unchanged', async () => {
    const path = join(folder, 'tunnel.json');
    const before = start(path);
    const worldId = createWorld(before);
    // The tunnel through the edge of a domain, and an opening the sea fills.
    await digAll(before, worldId, [...tunnelDigs('Edge tunnel').slice(0, 30), OPENING, WIDENING]);
    const dug = before.worlds.state(worldId);
    expect(dug.edits.bodies.length).toBe(1);
    const first = await hashes(before, worldId);
    expect(Object.keys(first.byKey).length).toBeGreaterThan(80);

    // Everything that can be generated is forgotten, and generated again.
    before.products.clearCaches();
    const again = await hashes(before, worldId);
    expect(again.byKey).toEqual(first.byKey);
    expect(again.sources.has('generated')).toBe(true);

    await stop(before);
    const after = start(path);
    const loaded = after.worlds.state(worldId);
    expect(loaded).not.toBe(dug);
    expect(loaded.world).toEqual(dug.world);
    expect(loaded.head).toEqual(dug.head);
    expect(loaded.edits).toEqual(dug.edits);
    expect(loaded.applied).toEqual(dug.applied);
    expect(loaded.outcomes).toEqual(dug.outcomes);
    expect(indexFor(loaded, null)).toEqual(indexFor(dug, null));
    expect([after.products.cache.size, after.generator.cached.entries]).toEqual([0, 0]);
    const third = await hashes(after, worldId);
    expect(third.byKey).toEqual(first.byKey);

    // An edit made before the restart is still the one that was made, and digging goes on.
    const resent = await post(after, {...next({...dug, head: {revision: INITIAL_REVISION, latestEditId: null}}, OPENING), editId: 'edit-31'});
    expect(((await resent.json()) as {outcome: unknown}).outcome).toEqual({status: 'applied', revision: {epoch: 0, sequence: 31}});
    expect(loaded.edits.digs.length).toBe(32);
    await digAll(after, worldId, [deepDig()]);
    expect(loaded.head.revision).toEqual({epoch: 0, sequence: 33});
  }, 30_000);

  test('keeps owners, tombstones, rejections and what is stored for whom', async () => {
    const path = join(folder, 'owners.json');
    const before = start(path);
    const [mine, theirs, gone] = [createWorld(before), createWorld(before, 'someone-else'), createWorld(before)];
    expect((await post(before, next(before.worlds.state(mine), deepDig()))).status).toBe(200);
    const rejected = {...next(before.worlds.state(mine), deepDig(1)), editId: 'late', predecessor: {kind: 'revision', revision: INITIAL_REVISION}} as const;
    const answer = (await (await post(before, rejected)).json()) as {outcome: {status: string}};
    expect(answer.outcome.status).toBe('rejected');
    expect((await remove(before, gone)).status).toBe(204);
    const stored = before.storedBytes.of(OWNER);
    await stop(before);

    const after = start(path);
    expect(after.worlds.ownedBy(OWNER).map(({worldId}) => worldId)).toEqual([mine]);
    expect(after.worlds.ownedBy('someone-else').map(({worldId}) => worldId)).toEqual([theirs]);
    expect(after.storedBytes.of(OWNER)).toBe(stored);
    expect(after.worldTotal(OWNER)).toBe(2);
    expect(after.tombstones.has(gone)).toBe(true);
    const statuses = await Promise.all([mine, theirs, gone].map(id => fetch(`${after.url}/worlds/${id}`).then(({status}) => status)));
    expect(statuses).toEqual([200, 404, 404]);
    expect((await post(after, {...rejected, worldId: gone})).status).toBe(404);
    expect(((await (await post(after, rejected)).json()) as typeof answer).outcome).toEqual(answer.outcome);
  });

  test('without the planet data keeps the worlds, which are whole again once it is back', async () => {
    const path = join(folder, 'without.json');
    const before = start(path);
    const worldId = createWorld(before);
    await digAll(before, worldId, [OPENING]);
    const {byKey} = await hashes(before, worldId);
    await stop(before);
    // It cannot tell whether the world would be the same, so it does not go on without the data.
    expect(() => start(path, '')).toThrow(/other planet data/);
    const after = start(path);
    expect((await hashes(after, worldId)).byKey).toEqual(byKey);
  });
});

describe('the file', () => {
  test('is written soon after a change, and before a deletion is answered', async () => {
    const path = join(folder, 'soon.json');
    const service = start(path);
    const [kept, gone] = [createWorld(service), createWorld(service)];
    expect((await post(service, next(service.worlds.state(kept), deepDig()))).status).toBe(200);
    expect((await remove(service, gone)).status).toBe(204);
    // As a crash would leave it now.
    const saved = JSON.parse(readFileSync(path, 'utf8')) as {worlds: {worldId: string}[]; tombstones: {worldId: string}[]};
    expect(saved.worlds.map(({worldId}) => worldId)).toEqual([kept]);
    expect(saved.tombstones.map(({worldId}) => worldId)).toEqual([gone]);

    expect((await post(service, next(service.worlds.state(kept), deepDig(1)))).status).toBe(200);
    const deadline = performance.now() + 10_000;
    while ((JSON.parse(readFileSync(path, 'utf8')) as {worlds: {edits: unknown[]}[]}).worlds[0]!.edits.length < 2) {
      if (performance.now() > deadline) throw new Error('the edit was never saved');
      await Bun.sleep(20);
    }
  });

  test('stays as it was when a new one cannot be written, and what a crash left beside it is ignored', async () => {
    const path = join(folder, 'atomic.json');
    const first = start(path);
    const worldId = createWorld(first);
    await stop(first);
    const good = readFileSync(path, 'utf8');

    // Half a file under the temporary name, as a crash while writing leaves it.
    writeFileSync(`${path}.tmp`, good.slice(0, 40));
    const second = start(path);
    expect(second.worlds.find(worldId)).toBeDefined();

    rmSync(`${path}.tmp`);
    mkdirSync(`${path}.tmp`);
    createWorld(second);
    await expect(stop(second)).rejects.toThrow();
    expect(readFileSync(path, 'utf8')).toBe(good);
    rmSync(`${path}.tmp`, {recursive: true});
  });
});

describe('a file that is not right', () => {
  type Saved = {
    format: number;
    planets: Record<string, string>;
    worlds: Record<string, unknown>[];
    tombstones: Record<string, unknown>[];
  };
  type Edit = {revision: {sequence: number}; operation: DigOperation} & Record<string, unknown>;
  let good = '';
  const path = join(folder, 'damaged.json');

  beforeAll(async () => {
    const service = start(path);
    const worldId = createWorld(service);
    await digAll(service, worldId, [OPENING, WIDENING, deepDig()]);
    const deleted = createWorld(service);
    await remove(service, deleted);
    await stop(service);
    good = readFileSync(path, 'utf8');
  });

  const edits = (saved: Saved): Edit[] => saved.worlds[0]!['edits'] as Edit[];
  const body = (saved: Saved): Record<string, unknown> => (saved.worlds[0]!['bodies'] as Record<string, unknown>[])[0]!;
  const damages: [string, (saved: Saved) => void][] = [
    ['another format', saved => (saved.format = 2)],
    ['another planet', saved => (saved.planets['dev'] = 'a'.repeat(64))],
    ['no worlds', saved => delete (saved as Partial<Saved>).worlds],
    ['no tombstones', saved => delete (saved as Partial<Saved>).tombstones],
    ['a world twice', saved => saved.worlds.push(saved.worlds[0]!)],
    ['a deleted world', saved => (saved.tombstones[0]!['worldId'] = saved.worlds[0]!['worldId'])],
    ['an id no world has', saved => (saved.worlds[0]!['worldId'] = '../x')],
    ['no owner', saved => (saved.worlds[0]!['ownerId'] = '')],
    ['an unknown profile', saved => (saved.worlds[0]!['profile'] = 'other')],
    ['another generator', saved => (saved.worlds[0]!['generatorVersion'] = '9.9.9')],
    ['another seed', saved => (saved.worlds[0]!['seed'] = 'AAAA')],
    ['another planetId', saved => (saved.worlds[0]!['planetId'] = 'a'.repeat(64))],
    ['no size', saved => (saved.worlds[0]!['storedBytes'] = -1)],
    ['a missing edit', saved => edits(saved).splice(1, 1)],
    ['edits out of order', saved => edits(saved).reverse()],
    ['an edit twice', saved => (edits(saved)[1]!['editId'] = edits(saved)[0]!['editId'])],
    ['an old schema', saved => (edits(saved)[0]!['schemaVersion'] = 1)],
    ['a dig no service applies', saved => (edits(saved)[0]!.operation = TOO_LARGE)],
    ['a dig of no size', saved => (edits(saved)[0]!.operation = {...OPENING, radiusMeters: 0})],
    ['fluid nowhere', saved => (edits(saved)[0]!['fluidBricks'] = [{level: 3, i: 0, j: 0, k: 0}])],
    ['a patch that is none', saved => (edits(saved)[0]!['patches'] = [{face: 9, level: 0, x: 0, y: 0}])],
    ['a patch that is too fine', saved => (edits(saved)[0]!['patches'] = [{face: 0, level: 18, x: 0, y: 0}])],
    ['a body no edit made', saved => (body(saved)['id'] = '0.9')],
    ['a body of something else', saved => (body(saved)['fluid'] = 'milk')],
    ['a body without a level', saved => (body(saved)['levelMeters'] = null)],
    ['a body in a dig that was not made', saved => (body(saved)['digs'] = [0, 7])],
    ['a body in the same dig twice', saved => (body(saved)['digs'] = [0, 0])],
    ['a body in a cavity that is none', saved => (body(saved)['networks'] = ['x'])],
    ['a rejection of an applied edit', saved => (saved.worlds[0]!['rejected'] = [{editId: 'edit-1', schemaVersion: 2, reason: ''}])],
  ];

  test.each(damages)('%s: the service does not start, and the file is left alone', (_label, damage) => {
    const saved = JSON.parse(good) as Saved;
    damage(saved);
    const text = JSON.stringify(saved);
    expect(text).not.toBe(good);
    writeFileSync(path, text);
    expect(() => start(path)).toThrow(WorldFileError);
    expect(readFileSync(path, 'utf8')).toBe(text);
  });

  test('half of one, or none at all', () => {
    writeFileSync(path, good.slice(0, good.length / 2));
    expect(() => start(path)).toThrow(WorldFileError);
    const missing = start(join(folder, 'missing.json'));
    expect(missing.worlds.size).toBe(0);
  });

  test('is not what the undamaged one is', async () => {
    writeFileSync(path, good);
    const service = start(path);
    const [state] = service.worlds.states();
    const key = formatProductKey(planetKey(state!.world.planetId, {type: 'patch', id: OPENED, channels: ['height']}));
    const response = await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {headers: {[HEADERS.worldId]: state!.world.worldId}});
    // The patch is known to be edited, so the planet's key for it is out of date.
    expect(response.status).toBe(409);
  });
});
