// Session cookies, how sessions end, and that the streams they opened end with them.
import {afterEach, describe, expect, test} from 'bun:test';
import type {ServiceOptions} from '@planet/service';
import {ALICE, BOB, SESSION, Setup, streamEnd} from './harness.ts';

const running: Setup[] = [];
function start(options: ServiceOptions = {}): Setup {
  const setup = new Setup(options);
  running.push(setup);
  return setup;
}
afterEach(async () => {
  await Promise.all(running.splice(0).map(setup => setup.stop()));
});

describe('the cookies', () => {
  test('are out of reach of scripts and other sites, and hold a random id only', async () => {
    const setup = start();
    const browser = setup.browser();
    const login = await browser.request('/auth/login');
    const [attempt, ...more] = login.headers.getSetCookie();
    expect(more).toEqual([]);
    expect(attempt).toMatch(/^__Host-planet-login=[\w-]{43}; Path=\/; Max-Age=(600|599); Secure; HttpOnly; SameSite=Lax$/);

    const callback = await browser.signIn(ALICE, setup.invitation());
    const [session, cleared] = callback.headers.getSetCookie();
    expect(session).toMatch(/^__Host-planet-session=[\w-]{43}; Path=\/; Max-Age=1209600; Secure; HttpOnly; SameSite=Strict$/);
    expect(cleared).toBe('__Host-planet-login=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax');
  });

  test('change at every sign-in, and the session before it ends', async () => {
    const setup = start();
    const browser = await setup.member(ALICE);
    const before = browser.cookies.get(SESSION)!;
    await browser.signIn(ALICE);
    expect(browser.cookies.get(SESSION)).not.toBe(before);
    expect(await browser.userId()).not.toBeNull();
    browser.cookies.set(SESSION, before);
    expect(await browser.userId()).toBeNull();
  });

  test('never keep a session id that someone else chose', async () => {
    const setup = start();
    const browser = setup.browser();
    browser.cookies.set(SESSION, 'chosen-by-someone-else');
    await browser.signIn(ALICE, setup.invitation());
    expect(browser.cookies.get(SESSION)).not.toBe('chosen-by-someone-else');
  });
});

describe('a session ends', () => {
  test('at sign-out: on the service, and with its streams, while other sessions go on', async () => {
    const setup = start();
    const [browser, elsewhere] = [await setup.member(ALICE), setup.browser()];
    await elsewhere.signIn(ALICE);
    const {worldId} = await browser.createWorld();
    const [stream, kept] = [
      await browser.request(`/events?worldId=${worldId}`),
      await elsewhere.request(`/events?worldId=${worldId}`),
    ];
    const cookie = browser.cookies.get(SESSION)!;
    const response = await browser.request('/auth/logout', {method: 'POST'});
    expect(response.status).toBe(200);
    expect(browser.cookies.has(SESSION)).toBe(false);
    await streamEnd(stream, 1_000);
    expect(setup.service.hub.listenersFor(worldId)).toBe(1);

    browser.cookies.set(SESSION, cookie);
    expect(await browser.userId()).toBeNull();
    expect(await elsewhere.userId()).not.toBeNull();
    await kept.body!.cancel();
  });

  test('when it is not used, and an open stream is not use', async () => {
    const setup = start({signIn: {sessionIdleMs: 300}, eventsKeepAliveMs: 20});
    const browser = await setup.member(ALICE);
    const {worldId} = await browser.createWorld();
    const stream = await browser.request(`/events?worldId=${worldId}`);
    // Use puts the end off: after this the session is older than the idle limit and still alive.
    for (let step = 0; step < 4; step++) {
      await Bun.sleep(100);
      expect(await browser.userId()).not.toBeNull();
    }
    await streamEnd(stream);
    expect(await browser.userId()).toBeNull();
  });

  test('after its longest time, however much it is used', async () => {
    const setup = start({signIn: {sessionAbsoluteMs: 300}});
    const browser = await setup.member(ALICE);
    const {worldId} = await browser.createWorld();
    const stream = await browser.request(`/events?worldId=${worldId}`);
    const use = setInterval(() => void browser.userId(), 50);
    try {
      await streamEnd(stream);
    } finally {
      clearInterval(use);
    }
    expect(await browser.userId()).toBeNull();
  });
});

describe('while the issuer is down', () => {
  test('sessions go on, new sign-ins fail, and they work again when it returns', async () => {
    const setup = start();
    const browser = await setup.member(ALICE);
    await setup.issuer.stop();
    const {worldId} = await browser.createWorld();
    expect((await browser.request(`/worlds/${worldId}`)).status).toBe(200);

    // A service that starts while the issuer is down starts all the same.
    const late = start();
    const {url} = late.issuer;
    await late.issuer.stop();
    expect((await late.browser().request('/auth/login')).status).toBe(503);
    const returned = Bun.serve({
      hostname: '127.0.0.1',
      port: Number(new URL(url).port),
      fetch: () => Response.json({issuer: url, authorization_endpoint: `${url}/authorize`}),
    });
    try {
      expect((await late.browser().request('/auth/login')).status).toBe(303);
    } finally {
      await returned.stop(true);
    }
  });
});

test('two users have two ids', async () => {
  const setup = start();
  const [alice, bob] = await Promise.all([setup.member(ALICE), setup.member(BOB)]);
  expect(await alice.userId()).not.toBe(await bob.userId());
});
