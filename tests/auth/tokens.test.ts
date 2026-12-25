// Sign-in against an issuer that signs real tokens, and everything altered about the answer.
import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import type {Forgery} from './fake-issuer.ts';
import {ALICE, ATTEMPT, ORIGIN, SESSION, Setup} from './harness.ts';

let setup: Setup;
beforeEach(() => {
  setup = new Setup();
});
afterEach(() => setup.stop());

describe('signing in', () => {
  test('with an invitation creates an account and a session, and returns to the application', async () => {
    const browser = setup.browser();
    expect(await browser.userId()).toBeNull();
    const back = await browser.leaveFor(ALICE, '/auth/login', {
      invitation: setup.invitation(),
      returnTo: '/?world=abc#view',
    });
    expect(back.startsWith(`${ORIGIN}/auth/callback?`)).toBe(true);
    expect(setup.issuer.scope).toBe('openid federated:id');

    const response = await browser.comeBack(back);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/?world=abc#view`);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await browser.userId()).toMatch(/^[0-9a-f-]{36}$/);

    const {logins} = (await (await browser.request('/auth/logins')).json()) as {logins: Record<string, unknown>[]};
    expect(logins).toHaveLength(1);
    expect(logins[0]).toMatchObject({issuer: setup.issuer.url, subject: ALICE.subject, connector: 'github'});
  });

  test('again, by opening the login address, reaches the same account', async () => {
    const first = await setup.member(ALICE);
    const browser = setup.browser();
    const start = await browser.request('/auth/login?returnTo=/planet');
    expect(start.status).toBe(303);
    const response = await browser.comeBack(setup.issuer.authorize(start.headers.get('location')!, ALICE));
    expect(response.headers.get('location')).toBe(`${ORIGIN}/planet`);
    expect(await browser.userId()).toBe(await first.userId());
  });
});

describe('an altered answer', () => {
  const anHourAgo = Math.floor(Date.now() / 1000) - 3600;
  const forgeries: [string, Forgery][] = [
    ['nonce', {claims: claims => ({...claims, nonce: 'another'})}],
    ['missing nonce', {claims: ({nonce: _, ...claims}) => claims}],
    ['issuer', {claims: claims => ({...claims, iss: 'https://auth.example.org'})}],
    ['audience', {claims: claims => ({...claims, aud: 'another-client'})}],
    ['expiry', {claims: claims => ({...claims, iat: anHourAgo - 60, exp: anHourAgo})}],
    ['signature', {foreignKey: true}],
    ['signature algorithm', {unsigned: true}],
  ];

  test.each(forgeries)('%s is rejected, and creates nothing', async (_, forgery) => {
    const browser = setup.browser();
    const invitation = setup.invitation();
    setup.issuer.forgery = forgery;
    const response = await browser.signIn(ALICE, invitation);
    expect(response.status).toBe(400);
    expect(browser.cookies.has(SESSION)).toBe(false);

    // The same login and invitation work once the token is genuine, so only the forgery was refused.
    setup.issuer.forgery = {};
    expect((await browser.signIn(ALICE, invitation)).status).toBe(303);
  });

  test('state is rejected, and does not spoil the sign-in it interrupts', async () => {
    const browser = setup.browser();
    const back = await browser.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()});
    const altered = new URL(back);
    altered.searchParams.set('state', 'another');
    expect((await browser.comeBack(altered.href)).status).toBe(400);
    altered.searchParams.delete('state');
    expect((await browser.comeBack(altered.href)).status).toBe(400);
    expect(await browser.userId()).toBeNull();
    expect((await browser.comeBack(back)).status).toBe(303);
  });

  test('a code from another sign-in is rejected', async () => {
    const [victim, attacker] = [setup.browser(), setup.browser()];
    const stolen = new URL(await attacker.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()}));
    const back = new URL(await victim.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()}));
    back.searchParams.set('code', stolen.searchParams.get('code')!);
    expect((await victim.comeBack(back.href)).status).toBe(400);
  });
});

describe('a callback', () => {
  test('without the cookie of the attempt is rejected', async () => {
    const [started, other] = [setup.browser(), setup.browser()];
    const back = await started.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()});
    expect((await other.comeBack(back)).status).toBe(400);
    expect(await other.userId()).toBeNull();
  });

  test('works once', async () => {
    const browser = setup.browser();
    const back = await browser.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()});
    const attempt = browser.cookies.get(ATTEMPT)!;
    expect((await browser.comeBack(back)).status).toBe(303);
    browser.cookies.set(ATTEMPT, attempt);
    expect((await browser.comeBack(back)).status).toBe(400);
  });

  test('works once even when two arrive together', async () => {
    const browser = setup.browser();
    const back = await browser.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()});
    const responses = await Promise.all([browser.comeBack(back), browser.comeBack(back)]);
    expect(responses.map(response => response.status).sort()).toEqual([303, 400]);
  });

  test('is refused once the attempt has expired', async () => {
    await setup.stop();
    setup = new Setup({signIn: {attemptTtlMs: 30}});
    const browser = setup.browser();
    const back = await browser.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation()});
    await Bun.sleep(40);
    expect((await browser.comeBack(back)).status).toBe(400);
  });
});

describe('return addresses', () => {
  const hostile = [
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/x/..//evil.example',
    'javascript:alert(1)',
    '@evil.example',
    '.evil.example',
    `//${new URL(ORIGIN).host}@evil.example`,
    '/auth/login',
    '/x/../auth/logout',
    '',
  ];

  test.each(hostile)('%j stays within the application', async returnTo => {
    const browser = setup.browser();
    const back = await browser.leaveFor(ALICE, '/auth/login', {invitation: setup.invitation(), returnTo});
    const location = (await browser.comeBack(back)).headers.get('location')!;
    expect(new URL(location).origin).toBe(ORIGIN);
    expect(location.startsWith(`${ORIGIN}/`)).toBe(true);
    expect(new URL(location).pathname.startsWith('/auth/')).toBe(false);
  });
});
