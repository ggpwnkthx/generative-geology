// A player of one world as the service sees them: requests over HTTP and nothing else. For tests that
// must not reach into the service, or cannot, because it is another process.
import {DEV_SEED, type DigOperation} from '@planet/core';
import {
  EDIT_SCHEMA_VERSION,
  formatProductKey,
  HEADERS,
  INITIAL_REVISION,
  parseEventMessage,
  planetKey,
  PROTOCOL_VERSION,
  worldKey,
  type EditedProductIndex,
  type EditResponse,
  type ProductRef,
  type Revision,
  type WorldResponse,
} from '@planet/protocol';

const JSON_BODY = {'content-type': 'application/json'};

export class Player {
  readonly #url: string;
  readonly world: WorldResponse;
  #edits = 0;

  private constructor(url: string, world: WorldResponse) {
    this.#url = url;
    this.world = world;
  }

  /** Creates a `dev` world of the development seed. */
  static async join(url: string): Promise<Player> {
    const response = await fetch(`${url}/worlds`, {
      method: 'POST',
      headers: JSON_BODY,
      body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
    });
    if (response.status !== 201) throw new Error(`no world: ${response.status} ${await response.text()}`);
    return new Player(url, (await response.json()) as WorldResponse);
  }

  /** Digs, after everything dug before, and returns the answer to an edit that was applied. */
  async dig(operation: DigOperation): Promise<EditResponse> {
    const before = this.#edits++;
    const response = await fetch(`${this.#url}/edits`, {
      method: 'POST',
      headers: JSON_BODY,
      body: JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        worldId: this.world.worldId,
        editId: `edit-${before + 1}`,
        predecessor: before === 0 ? {kind: 'revision', revision: INITIAL_REVISION} : {kind: 'edit', editId: `edit-${before}`},
        schemaVersion: EDIT_SCHEMA_VERSION,
        operation,
      }),
    });
    if (response.status !== 200) throw new Error(`edit ${before + 1}: ${response.status} ${await response.text()}`);
    const body = (await response.json()) as EditResponse;
    if (body.outcome.status !== 'applied') throw new Error(`edit ${before + 1}: ${JSON.stringify(body.outcome)}`);
    return body;
  }

  /** The key of a product at a revision, or of the planet's own where nothing was edited. */
  keyOf(ref: ProductRef, revision: Revision | null): string {
    const {worldId, planetId} = this.world;
    return formatProductKey(revision === null ? planetKey(planetId, ref) : worldKey(worldId, ref, revision));
  }

  fetch(ref: ProductRef, revision: Revision | null): Promise<Response> {
    return fetch(`${this.#url}/products?key=${encodeURIComponent(this.keyOf(ref, revision))}`, {
      headers: {[HEADERS.worldId]: this.world.worldId},
    });
  }

  /** The edited-product index of the whole world, as an event stream begins with it. */
  async index(): Promise<EditedProductIndex> {
    const response = await fetch(`${this.#url}/events?worldId=${this.world.worldId}`);
    if (response.status !== 200 || response.body === null) throw new Error(`no event stream: ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('\n\n')) {
      const {value, done} = await reader.read();
      if (done) throw new Error('the stream ended before its first event');
      text += decoder.decode(value, {stream: true});
    }
    await reader.cancel();
    const lines = text.slice(0, text.indexOf('\n\n')).split('\n');
    const field = (name: string): string => lines.flatMap(line => (line.startsWith(`${name}:`) ? [line.slice(name.length + 1).trim()] : [])).join('\n');
    const message = parseEventMessage(field('event'), field('data'));
    if (!message.ok) throw new Error(message.error);
    if (message.value.type !== 'snapshot') throw new Error(`the stream began with "${message.value.type}"`);
    return message.value.index;
  }
}
