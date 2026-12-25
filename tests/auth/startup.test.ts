// What the service agrees to start with, whom it listens to, and what changes without sign-in.
import {afterEach, describe, expect, test} from 'bun:test';
import {DEV_SEED} from '@planet/core';
import {PROTOCOL_VERSION} from '@planet/protocol';
import {clientAddress, loadConfig, startService, type Service, type ServiceConfig} from '@planet/service';
import {DEFAULT_KEEP_ALIVE_MS} from '../../src/service/http/context.ts';
import {debugAllowed} from '../../src/service/http/guards.ts';
import {DEFAULT_IDLE_TIMEOUT_SECONDS} from '../../src/service/http/server.ts';

const SIGN_IN_ENV = {
  PGS_OIDC_ISSUER: 'https://auth.example.test', // Never contacted: no test here signs in.
  PGS_OIDC_CLIENT_SECRET: 'the-secret',
  PGS_PUBLIC_ORIGIN: 'https://play.example.test',
};
const signIn = loadConfig(SIGN_IN_ENV, 2).signIn!;
const BASE: ServiceConfig = {host: '127.0.0.1', port: 0, workers: 1, maxQueue: 2};

const running: Service[] = [];
function start(overrides: Partial<ServiceConfig> = {}): Service {
  const service = startService({...BASE, ...overrides});
  running.push(service);
  return service;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

describe('the configuration', () => {
  test('of sign-in is read as a whole', () => {
    expect(signIn).toEqual({
      issuer: 'https://auth.example.test',
      clientId: 'planet-service',
      clientSecret: 'the-secret',
      publicOrigin: 'https://play.example.test',
    });
    expect(loadConfig({...SIGN_IN_ENV, PGS_OIDC_CLIENT_ID: 'other'}, 2).signIn?.clientId).toBe('other');
  });

  test('of half a sign-in is refused, and never taken for none', () => {
    for (const name of Object.keys(SIGN_IN_ENV)) {
      expect(() => loadConfig({...SIGN_IN_ENV, [name]: ''}, 2)).toThrow(name);
    }
    expect(() => loadConfig({PGS_OIDC_CLIENT_ID: 'planet-service'}, 2)).toThrow('PGS_OIDC_ISSUER');
  });

  test.each([
    ['PGS_OIDC_ISSUER', 'http://auth.example.test'],
    ['PGS_PUBLIC_ORIGIN', 'http://play.example.test'],
    ['PGS_PUBLIC_ORIGIN', 'https://play.example.test/'],
    ['PGS_PUBLIC_ORIGIN', 'https://play.example.test/app'],
    ['PGS_PUBLIC_ORIGIN', 'play.example.test'],
    ['PGS_PROXY_ADDRESSES', 'proxy.internal'],
    ['PGS_PROXY_ADDRESSES', '10.0.0.2,'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => loadConfig({...SIGN_IN_ENV, [name]: value}, 2)).toThrow(name);
  });

  test('reads the proxy’s addresses in one spelling', () => {
    const {proxyAddresses} = loadConfig({PGS_PROXY_ADDRESSES: '10.0.0.2, ::FFFF:10.0.0.3,2001:DB8:0::1'}, 2);
    expect(proxyAddresses).toEqual(['10.0.0.2', '10.0.0.3', '2001:db8::1']);
  });

  test('outlasts the proxy’s idle connections and keeps streams talking', () => {
    expect(DEFAULT_IDLE_TIMEOUT_SECONDS).toBe(180);
    expect(DEFAULT_KEEP_ALIVE_MS).toBe(20_000);
  });
});

describe('listening', () => {
  test('without sign-in is refused anywhere but loopback, proxy or not', () => {
    expect(() => start({host: '0.0.0.0'})).toThrow(/loopback/);
    expect(() => start({host: '0.0.0.0', proxyAddresses: ['10.0.0.2']})).toThrow(/loopback/);
  });

  test('with sign-in beyond loopback needs the proxy’s address', () => {
    expect(() => start({host: '0.0.0.0', signIn})).toThrow(/PGS_PROXY_ADDRESSES/);
    expect(() => start({host: '0.0.0.0', signIn, proxyAddresses: []})).toThrow(/PGS_PROXY_ADDRESSES/);
  });

  test('with sign-in answers the proxy and nobody else', async () => {
    const ask = async (proxyAddresses: string[], paths: string[]): Promise<number[]> => {
      const {port} = start({host: '0.0.0.0', signIn, proxyAddresses});
      // Claiming to have been forwarded by the proxy does not help.
      const headers = {'x-forwarded-for': '10.0.0.2'};
      return Promise.all(paths.map(async path => (await fetch(`http://127.0.0.1:${port}${path}`, {headers})).status));
    };
    expect(await ask(['10.0.0.2'], ['/health', '/auth/session', '/auth/login', '/worlds/x'])).toEqual([403, 403, 403, 403]);
    expect(await ask(['10.0.0.2', '127.0.0.1'], ['/health', '/auth/session', '/worlds/x'])).toEqual([200, 401, 401]);
  });
});

describe('the client’s address', () => {
  const config: ServiceConfig = {...BASE, signIn, proxyAddresses: ['10.0.0.2', '10.0.0.3']};
  const cases: [string, string, string | null, string | null][] = [
    ['is what the proxy saw', '10.0.0.2', '203.0.113.7', '203.0.113.7'],
    ['is not what the client claims to the proxy', '10.0.0.2', '127.0.0.1, 203.0.113.7', '203.0.113.7'],
    ['is found past a second proxy', '::ffff:10.0.0.2', '203.0.113.7, 10.0.0.3', '203.0.113.7'],
    ['is unknown when the proxy does not say', '10.0.0.2', null, null],
    ['is unknown when the proxy says nonsense', '10.0.0.2', '203.0.113.7, unknown', null],
    ['is not taken from anyone else', '198.51.100.1', '127.0.0.1', null],
    ['is the peer’s when nothing is forwarded', '198.51.100.1', null, '198.51.100.1'],
  ];
  test.each(cases)('%s', (_, peer, forwarded, expected) => {
    const headers = new Headers(forwarded === null ? {} : {'x-forwarded-for': forwarded});
    expect(clientAddress(peer, headers, config)).toBe(expected);
  });

  test('decides the debug modes, so a proxy on this machine does not open them to everyone', () => {
    const hosted: ServiceConfig = {...BASE, signIn, proxyAddresses: ['127.0.0.1']};
    expect(debugAllowed('127.0.0.1', new Headers({'x-forwarded-for': '203.0.113.7'}), hosted)).toBe(false);
    expect(debugAllowed('127.0.0.1', new Headers(), hosted)).toBe(false);
    // The developer, coming through a proxy on another machine.
    const remote: ServiceConfig = {...hosted, proxyAddresses: ['10.0.0.2']};
    expect(debugAllowed('10.0.0.2', new Headers({'x-forwarded-for': '127.0.0.1'}), remote)).toBe(true);
    expect(debugAllowed('127.0.0.1', new Headers(), BASE)).toBe(true);
  });

  test('without sign-in, health tells the developer that the debug modes may be used', async () => {
    const health = (await (await fetch(`${start().url}/health`)).json()) as {debug: {allowed: boolean}};
    expect(health.debug.allowed).toBe(true);
  });
});

describe('without sign-in', () => {
  test('everyone on this machine is the development user, and no header or cookie is needed', async () => {
    const service = start();
    const session = await fetch(`${service.url}/auth/session`);
    expect(await session.json()).toEqual({protocolVersion: PROTOCOL_VERSION, userId: 'development-user'});
    expect((await fetch(`${service.url}/auth/login`)).status).toBe(404);

    const body = JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'});
    const create = (headers: Record<string, string>): Promise<Response> =>
      fetch(`${service.url}/worlds`, {method: 'POST', body, headers});
    // As curl does, and as the viewer does through its development server.
    const created = await create({});
    expect(created.status).toBe(201);
    expect((await create({origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin'})).status).toBe(201);
    // A page on the internet must not drive a developer's service.
    expect((await create({origin: 'https://evil.example', 'sec-fetch-site': 'cross-site'})).status).toBe(403);

    const {worldId} = (await created.json()) as {worldId: string};
    expect((await fetch(`${service.url}/worlds/${worldId}`, {method: 'DELETE'})).status).toBe(204);
    expect((await fetch(`${service.url}/worlds/${worldId}`)).status).toBe(404);
    expect(service.worldTotal('development-user')).toBe(2);
  });
});
