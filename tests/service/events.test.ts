// The event stream: the opening snapshot, live updates, keep-alives, and no replay.
import {afterEach, describe, expect, test} from 'bun:test';
import {DEV_SEED} from '@planet/core';
import {
  EDIT_SCHEMA_VERSION,
  formatBrickBox,
  formatProductKey,
  HEADERS,
  parseEventMessage,
  planetKey,
  PROTOCOL_VERSION,
  type EditRequest,
  type EventMessage,
  type ProductRef,
  type WorldResponse,
} from '@planet/protocol';
import {startService, type Service, type ServiceOptions} from '@planet/service';
import {deepBrick, OPENED, OPENING, PLANET_DATA} from './digging.ts';

const running: Service[] = [];
function start(eventsKeepAliveMs = 20_000, options: ServiceOptions = {}): Service {
  const service = startService(
    {host: '127.0.0.1', port: 0, workers: 2, maxQueue: 64, planetData: PLANET_DATA},
    {eventsKeepAliveMs, holdMs: 50, ...options},
  );
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

type Frame = {event: string; data: string};

/** Reads server-sent events from a response body, one frame at a time. */
class EventReader {
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  #buffer = '';

  constructor(response: Response) {
    if (response.body === null) throw new Error('the stream has no body');
    this.#reader = response.body.getReader();
  }

  async next(): Promise<Frame> {
    for (;;) {
      const frame = this.#take();
      if (frame !== null) return frame;
      const {value, done} = await this.#reader.read();
      if (done) throw new Error('the stream ended');
      this.#buffer += new TextDecoder().decode(value, {stream: true});
    }
  }

  /** The next message, parsed and validated by the protocol's own parser. */
  async message(): Promise<EventMessage> {
    const frame = await this.next();
    const parsed = parseEventMessage(frame.event, frame.data);
    if (!parsed.ok) throw new Error(`${frame.event}: ${parsed.error}`);
    return parsed.value;
  }

  /** Reads until a message of this type arrives. */
  async until(type: EventMessage['type']): Promise<EventMessage> {
    for (;;) {
      const message = await this.message();
      if (message.type === type) return message;
    }
  }

  async cancel(): Promise<void> {
    await this.#reader.cancel();
  }

  #take(): Frame | null {
    const index = this.#buffer.indexOf('\n\n');
    if (index < 0) return null;
    const frame = this.#buffer.slice(0, index);
    this.#buffer = this.#buffer.slice(index + 2);
    let event = 'message';
    const data: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
      else if (line.startsWith('data:')) data.push(line.slice('data:'.length).trim());
    }
    return {event, data: data.join('\n')};
  }
}

async function createWorld(service: Service): Promise<WorldResponse> {
  const response = await fetch(`${service.url}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
  });
  return (await response.json()) as WorldResponse;
}

function openStream(service: Service, worldId: string, query = ''): Promise<Response> {
  return fetch(`${service.url}/events?worldId=${worldId}${query}`, {headers: {[HEADERS.worldId]: worldId}});
}

function dig(worldId: string, editId: string): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation: OPENING,
  };
}

const PATCH: ProductRef = {type: 'patch', id: OPENED, channels: ['height', 'material']};
const BRICK: ProductRef = {
  type: 'brick',
  id: deepBrick(),
  channels: ['material', 'density', 'fluid'],
};

describe('opening a stream', () => {
  test('begins with the world revision, the index for the area and the job states', async () => {
    const service = start();
    const world = await createWorld(service);
    const response = await openStream(service, world.worldId);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get(HEADERS.profile)).toBe('dev');

    const reader = new EventReader(response);
    const snapshot = await reader.message();
    expect(snapshot.type).toBe('snapshot');
    if (snapshot.type !== 'snapshot') return;
    expect(snapshot.worldId).toBe(world.worldId);
    expect(snapshot.worldRevision).toEqual({epoch: 0, sequence: 0});
    expect(snapshot.index).toEqual({products: [], bricks: []});
    expect(snapshot.jobs).toEqual([]);
    await reader.cancel();
  });

  test('the snapshot shows the index an area holds after an edit', async () => {
    const service = start();
    const world = await createWorld(service);
    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });

    const whole = new EventReader(await openStream(service, world.worldId));
    const snapshot = await whole.message();
    if (snapshot.type !== 'snapshot') throw new Error('expected a snapshot');
    expect(snapshot.index.products.length).toBeGreaterThan(0);
    expect(snapshot.index.bricks.length).toBeGreaterThan(0);
    expect(snapshot.worldRevision).toEqual({epoch: 0, sequence: 1});
    await whole.cancel();

    const {i, j, k} = deepBrick();
    const elsewhere = formatBrickBox({i0: i, j0: j, k0: k, i1: i, j1: j, k1: k});
    const away = new EventReader(await openStream(service, world.worldId, `&area=${elsewhere}`));
    const narrow = await away.message();
    if (narrow.type !== 'snapshot') throw new Error('expected a snapshot');
    expect(narrow.index.bricks).toEqual([]);
    expect(narrow.index.products.filter(({identity}) => identity.type === 'brick')).toEqual([]);
    await away.cancel();
  });

  test('refuses a request it cannot read', async () => {
    const service = start();
    const world = await createWorld(service);
    expect((await fetch(`${service.url}/events`)).status).toBe(400);
    expect((await openStream(service, 'nope')).status).toBe(404);
    expect((await openStream(service, world.worldId, '&area=nonsense')).status).toBe(400);
    expect((await fetch(`${service.url}/events?worldId=${world.worldId}`, {method: 'POST'})).status).toBe(405);
  });
});

describe('live updates', () => {
  test('an edit arrives as a revision event with its index changes', async () => {
    const service = start();
    const world = await createWorld(service);
    const reader = new EventReader(await openStream(service, world.worldId));
    await reader.message(); // the snapshot

    const edit = await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });
    expect(edit.status).toBe(200);

    const revision = await reader.until('revision');
    if (revision.type !== 'revision') throw new Error('expected a revision event');
    expect(revision.worldRevision).toEqual({epoch: 0, sequence: 1});
    expect(revision.changes.length).toBeGreaterThan(0);
    expect(revision.changes.some(change => change.kind === 'brick')).toBe(true);
    await reader.cancel();
  });

  test('a product being generated arrives as job events', async () => {
    const service = start();
    const world = await createWorld(service);
    const reader = new EventReader(await openStream(service, world.worldId));
    await reader.message();

    const key = formatProductKey(planetKey(world.planetId, BRICK));
    const product = await fetch(`${service.url}/products?key=${encodeURIComponent(key)}`, {
      headers: {[HEADERS.worldId]: world.worldId},
    });
    expect(product.status).toBe(200);

    const states: string[] = [];
    for (;;) {
      const message = await reader.message();
      if (message.type !== 'job') continue;
      states.push(message.job.state);
      if (message.job.state === 'done' || message.job.state === 'failed') break;
    }
    expect(states).toContain('done');
    expect(states).not.toContain('failed');
    await reader.cancel();
  });

  test('an idle stream is kept open by keep-alive messages', async () => {
    const service = start(20);
    const world = await createWorld(service);
    const reader = new EventReader(await openStream(service, world.worldId));
    await reader.message();
    expect((await reader.until('keep-alive')).type).toBe('keep-alive');
    expect((await reader.until('keep-alive')).type).toBe('keep-alive');
    await reader.cancel();
  });

  test('a silent stream outlives the idle timeout, and still carries the next edit', async () => {
    // No keep-alive comes in time to help: only the stream's exemption can keep it open.
    const service = start(60_000, {idleTimeoutSeconds: 1});
    const world = await createWorld(service);
    const reader = new EventReader(await openStream(service, world.worldId));
    await reader.message(); // the snapshot

    // Another connection, opened after the stream, asks for one it is refused and is then left
    // alone. A refusal earns no exemption, so the service closes it for being idle; and by then
    // the timeout has run out for the stream as well.
    await new Promise<void>((resolve, reject) => {
      Bun.connect({
        hostname: '127.0.0.1',
        port: service.port,
        socket: {
          open: socket => void socket.write('GET /events?worldId=nope HTTP/1.1\r\nHost: localhost\r\n\r\n'),
          data: () => {},
          close: () => resolve(),
        },
      }).catch(reject);
    });

    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });
    const revision = await reader.until('revision');
    if (revision.type !== 'revision') throw new Error('expected a revision event');
    expect(revision.worldRevision).toEqual({epoch: 0, sequence: 1});
    await reader.cancel();
  }, 20_000);

  test('old events are never replayed to a stream that opens later', async () => {
    const service = start(20);
    const world = await createWorld(service);
    await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(world.worldId, 'edit-1')),
    });

    const reader = new EventReader(await openStream(service, world.worldId));
    const snapshot = await reader.message();
    if (snapshot.type !== 'snapshot') throw new Error('expected a snapshot');
    // The edit is in the snapshot, not replayed as an event: what arrives next is a keep-alive.
    expect(snapshot.worldRevision).toEqual({epoch: 0, sequence: 1});
    const next = await reader.next();
    expect(next.event).toBe('keep-alive');
    await reader.cancel();
  });

  test('a closed stream stops listening', async () => {
    const service = start();
    const world = await createWorld(service);
    const reader = new EventReader(await openStream(service, world.worldId));
    await reader.message();
    expect(service.hub.listenersFor(world.worldId)).toBe(1);
    await reader.cancel();
    await Bun.sleep(20);
    expect(service.hub.listenersFor(world.worldId)).toBe(0);
  });
});

describe('the protocol with and without a stream open', () => {
  /** One scripted conversation: a product, an edit, and the product the edit re-keyed. */
  async function run(service: Service, worldId: string): Promise<Record<string, unknown>> {
    const planetScoped = formatProductKey(planetKey(service.worlds.state(worldId).world.planetId, PATCH));
    const before = await fetch(`${service.url}/products?key=${encodeURIComponent(planetScoped)}`, {
      headers: {[HEADERS.worldId]: worldId},
    });
    const hashBefore = before.headers.get(HEADERS.productHash);

    const edit = await fetch(`${service.url}/edits`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(dig(worldId, 'edit-1')),
    });
    const editBody = (await edit.json()) as {outcome: unknown; worldRevision: unknown; rebuiltProducts: {key: string}[]};

    const after = await fetch(`${service.url}/products?key=${encodeURIComponent(editBody.rebuiltProducts[0]!.key)}`, {
      headers: {[HEADERS.worldId]: worldId},
    });
    return {
      statusBefore: before.status,
      hashBefore,
      outcome: editBody.outcome,
      worldRevision: editBody.worldRevision,
      statusAfter: after.status,
      hashAfter: after.headers.get(HEADERS.productHash),
    };
  }

  test('answers identically', async () => {
    const withoutStream = start();
    const withStream = start();

    const first = await createWorld(withoutStream);
    const second = await createWorld(withStream);
    const reader = new EventReader(await openStream(withStream, second.worldId));
    await reader.message();

    const quiet = await run(withoutStream, first.worldId);
    const watched = await run(withStream, second.worldId);

    expect(watched).toEqual(quiet);
    // The watched run really did have a stream open for the whole conversation.
    expect((await reader.until('revision')).type).toBe('revision');
    await reader.cancel();
  });
});
