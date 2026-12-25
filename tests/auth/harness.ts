// A service with sign-in, the issuer it trusts, and browsers that use them.
import {DEV_SEED} from '@planet/core';
import {EDIT_SCHEMA_VERSION, formatProductKey, planetKey, PROTOCOL_VERSION, type EditRequest, type WorldResponse} from '@planet/protocol';
import {startService, type Service, type ServiceConfig, type ServiceOptions} from '@planet/service';
import {OPENED, OPENING, PLANET_DATA} from '../service/digging.ts';
import {CLIENT_ID, CLIENT_SECRET, FakeIssuer, type Person} from './fake-issuer.ts';

/** What browsers call the service. It is not where the service listens: a proxy is in between. */
export const ORIGIN = 'https://play.example.test';
export const SESSION = '__Host-planet-session';
export const ATTEMPT = '__Host-planet-login';

export const ALICE: Person = {subject: 'github-alice', connector: 'github'};
export const ALICE_DISCORD: Person = {subject: 'discord-alice', connector: 'discord'};
export const BOB: Person = {subject: 'github-bob', connector: 'github'};

export type RequestOptions = {
  readonly method?: string;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  /** Cookies the browser holds back, as it does the Strict one on a redirect from another site. */
  readonly withhold?: readonly string[];
};

export type Step = {readonly redirect: string};

/** One browser profile: a cookie jar, and the headers a browser adds by itself. */
export class Browser {
  readonly cookies = new Map<string, string>();
  readonly #world: Setup;

  constructor(world: Setup) {
    this.#world = world;
  }

  async request(address: string, options: RequestOptions = {}): Promise<Response> {
    const {method = 'GET', body, headers = {}, withhold = []} = options;
    const path = address.startsWith(ORIGIN) ? address.slice(ORIGIN.length) : address;
    const cookie = [...this.cookies]
      .filter(([name]) => !withhold.includes(name))
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    const response = await fetch(`${this.#world.service.url}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...(cookie === '' ? {} : {cookie}),
        ...(method === 'GET' ? {} : {origin: ORIGIN, 'x-planet-request': '1'}),
        ...headers,
      },
      ...(body === undefined ? {} : {body: typeof body === 'string' ? body : JSON.stringify(body)}),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = '', ...attributes] = line.split(';');
      const name = pair.slice(0, pair.indexOf('='));
      if (attributes.some(attribute => attribute.trim() === 'Max-Age=0')) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(pair.indexOf('=') + 1));
    }
    return response;
  }

  /** Starts a sign-in, or a link, and returns the callback address the issuer sends back. */
  async leaveFor(person: Person, path: '/auth/login' | '/auth/link', body: unknown = {}): Promise<string> {
    const response = await this.request(path, {method: 'POST', body});
    if (response.status !== 200) throw new Error(`${path} answered ${response.status}`);
    return this.#world.issuer.authorize(((await response.json()) as Step).redirect, person);
  }

  /** Follows the redirect back from the issuer, without the Strict cookie. */
  comeBack(callback: string): Promise<Response> {
    return this.request(callback, {withhold: [SESSION]});
  }

  async signIn(person: Person, invitation?: string): Promise<Response> {
    return this.comeBack(await this.leaveFor(person, '/auth/login', invitation === undefined ? {} : {invitation}));
  }

  /** The signed-in user's id, or null. */
  async userId(): Promise<string | null> {
    const response = await this.request('/auth/session');
    return response.status === 200 ? ((await response.json()) as {userId: string}).userId : null;
  }

  async createWorld(profile: 'dev' | 'release' = 'dev'): Promise<WorldResponse> {
    const response = await this.request('/worlds', {
      method: 'POST',
      body: {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile},
    });
    if (response.status !== 201) throw new Error(`creating a world answered ${response.status}`);
    return (await response.json()) as WorldResponse;
  }
}

export class Setup {
  readonly issuer: FakeIssuer;
  readonly service: Service;

  constructor(options: ServiceOptions = {}, config: Partial<ServiceConfig> = {}) {
    this.issuer = new FakeIssuer();
    this.service = startService(
      {
        host: '127.0.0.1',
        port: 0,
        workers: 1,
        maxQueue: 64,
        planetData: PLANET_DATA,
        signIn: {issuer: this.issuer.url, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, publicOrigin: ORIGIN},
        ...config,
      },
      {holdMs: 50, ...options},
    );
  }

  browser(): Browser {
    return new Browser(this);
  }

  invitation(): string {
    return this.service.signIn!.invitations.create().code;
  }

  /** A browser in which this person has just created an account. */
  async member(person: Person): Promise<Browser> {
    const browser = this.browser();
    const response = await browser.signIn(person, this.invitation());
    if (response.status !== 303) throw new Error(`signing in answered ${response.status}`);
    return browser;
  }

  async stop(): Promise<void> {
    await Promise.all([this.service.stop(), this.issuer.stop()]);
  }
}

export function patchKey(world: WorldResponse): string {
  return formatProductKey(
    planetKey(world.planetId, {type: 'patch', id: OPENED, channels: ['height', 'material']}),
  );
}

export function dig(worldId: string, editId = 'edit-1', after?: string): EditRequest {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId,
    editId,
    predecessor:
      after === undefined ? {kind: 'revision', revision: {epoch: 0, sequence: 0}} : {kind: 'edit', editId: after},
    schemaVersion: EDIT_SCHEMA_VERSION,
    operation: OPENING,
  };
}

/** Everything about an answer that a caller could tell two of them apart by, except the clock. */
export async function visible(response: Response): Promise<{status: number; headers: [string, string][]; body: string}> {
  return {
    status: response.status,
    headers: [...response.headers].filter(([name]) => name !== 'date').sort(([a], [b]) => (a < b ? -1 : 1)),
    body: await response.text(),
  };
}

/** Resolves when the stream ends; fails if it is still open after the time given. */
export async function streamEnd(response: Response, withinMs = 5_000): Promise<void> {
  const reader = response.body!.getReader();
  const ended = (async (): Promise<boolean> => {
    while (!(await reader.read()).done);
    return true;
  })();
  if (!(await Promise.race([ended, Bun.sleep(withinMs).then(() => false)]))) throw new Error('the stream is still open');
}
