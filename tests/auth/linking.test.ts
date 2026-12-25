// Linking a second login, merging two accounts, and keeping the last login.
import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import type {LinkOffer} from '../../src/service/auth/linking.ts';
import {ALICE, ALICE_DISCORD, ATTEMPT, BOB, ORIGIN, SESSION, Setup, streamEnd, type Browser} from './harness.ts';

let setup: Setup;
beforeEach(() => {
  setup = new Setup();
});
afterEach(() => setup.stop());

async function offerIn(browser: Browser): Promise<LinkOffer> {
  const response = await browser.request('/auth/link');
  expect(response.status).toBe(200);
  return (await response.json()) as LinkOffer;
}

function confirm(browser: Browser, {action, offer}: Pick<LinkOffer, 'action' | 'offer'>): Promise<Response> {
  return browser.request('/auth/link/confirm', {method: 'POST', body: {action, offer}});
}

const loginsOf = async (browser: Browser): Promise<{issuer: string; subject: string; connector: string}[]> =>
  ((await (await browser.request('/auth/logins')).json()) as {logins: {issuer: string; subject: string; connector: string}[]})
    .logins;

describe('linking a login', () => {
  test('works when the callback gets no session cookie, and only once it is confirmed', async () => {
    const browser = await setup.member(ALICE);
    const user = await browser.userId();
    const back = await browser.leaveFor(ALICE_DISCORD, '/auth/link', {returnTo: '/settings'});
    const response = await browser.comeBack(back); // withholds the session cookie
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/settings`);

    // Verified, but not linked: the login still leads nowhere.
    expect(await loginsOf(browser)).toHaveLength(1);
    expect((await setup.browser().signIn(ALICE_DISCORD)).status).toBe(403);

    const offer = await offerIn(browser);
    expect(offer).toMatchObject({action: 'link', connector: 'discord', worlds: [], logins: []});
    expect((await confirm(browser, offer)).status).toBe(200);
    expect((await loginsOf(browser)).map(login => login.connector)).toEqual(['github', 'discord']);

    const elsewhere = setup.browser();
    expect((await elsewhere.signIn(ALICE_DISCORD)).status).toBe(303);
    expect(await elsewhere.userId()).toBe(user);
    // The confirmation worked once.
    expect((await confirm(browser, offer)).status).toBe(404);
  });

  test('cannot be confirmed from another session, or once the session has ended', async () => {
    const browser = await setup.member(ALICE);
    await browser.comeBack(await browser.leaveFor(ALICE_DISCORD, '/auth/link'));
    const offer = await offerIn(browser);
    const [attempt, session] = [browser.cookies.get(ATTEMPT)!, browser.cookies.get(SESSION)!];

    // Another user, and the same user signed in elsewhere, each holding the attempt's cookie.
    const sameUser = setup.browser();
    await sameUser.signIn(ALICE);
    for (const other of [await setup.member(BOB), sameUser]) {
      other.cookies.set(ATTEMPT, attempt);
      expect((await other.request('/auth/link')).status).toBe(404);
      expect((await confirm(other, offer)).status).toBe(404);
    }

    await browser.request('/auth/logout', {method: 'POST'});
    browser.cookies.set(ATTEMPT, attempt).set(SESSION, session);
    expect((await confirm(browser, offer)).status).toBe(401);
    expect(setup.service.signIn!.accounts.findLogin(setup.issuer.url, ALICE_DISCORD.subject)).toBeNull();
  });

  test('needs a recent sign-in', async () => {
    await setup.stop();
    setup = new Setup({signIn: {recentSignInMs: 20}});
    const browser = await setup.member(ALICE);
    await Bun.sleep(30);
    expect((await browser.request('/auth/link', {method: 'POST'})).status).toBe(403);
  });

  test('can be cancelled, and a login that is linked already changes nothing', async () => {
    const browser = await setup.member(ALICE);
    await browser.comeBack(await browser.leaveFor(ALICE_DISCORD, '/auth/link'));
    await browser.request('/auth/link/cancel', {method: 'POST'});
    expect((await browser.request('/auth/link')).status).toBe(404);

    await browser.comeBack(await browser.leaveFor(ALICE, '/auth/link'));
    const offer = await offerIn(browser);
    expect(offer.action).toBe('already-linked');
    expect((await confirm(browser, offer)).status).toBe(409);
    expect(await loginsOf(browser)).toHaveLength(1);
  });

  test('never happens because email addresses match', async () => {
    const email = 'alice@example.test';
    const first = await setup.member({...ALICE, email});
    expect((await setup.browser().signIn({...ALICE_DISCORD, email})).status).toBe(403);
    const second = await setup.member({...ALICE_DISCORD, email});
    expect(await second.userId()).not.toBe(await first.userId());
    expect(setup.issuer.scope).not.toContain('email');
  });
});

describe('merging two accounts', () => {
  test('shows what will move, and moves it all once that is confirmed', async () => {
    const [current, other] = [await setup.member(ALICE), await setup.member(ALICE_DISCORD)];
    const [userId, otherId] = [(await current.userId())!, (await other.userId())!];
    const kept = await current.createWorld();
    const moving = await other.createWorld();
    const deleted = await other.createWorld();
    await other.request(`/worlds/${deleted.worldId}`, {method: 'DELETE'});
    const stream = await other.request(`/events?worldId=${moving.worldId}`);

    await current.comeBack(await current.leaveFor(ALICE_DISCORD, '/auth/link'));
    const offer = await offerIn(current);
    expect(offer.action).toBe('merge');
    expect(offer.worlds).toEqual([{worldId: moving.worldId, planetId: moving.planetId, profile: 'dev'}]);
    expect(offer.deletedWorlds).toBe(1);
    expect(offer.logins.map(login => login.connector)).toEqual(['discord']);

    // Nothing has moved, and agreeing to a mere link does not merge.
    expect((await confirm(current, {...offer, action: 'link'})).status).toBe(409);
    expect((await current.request(`/worlds/${moving.worldId}`)).status).toBe(404);
    expect(await other.userId()).toBe(otherId);

    expect((await confirm(current, offer)).status).toBe(200);
    for (const {worldId} of [kept, moving]) expect((await current.request(`/worlds/${worldId}`)).status).toBe(200);
    expect((await current.request(`/worlds/${deleted.worldId}`)).status).toBe(404);
    expect(setup.service.worldTotal(userId)).toBe(3);
    expect(setup.service.worldTotal(otherId)).toBe(0);
    expect(await current.userId()).toBe(userId);

    // The other account is gone, with its sessions and streams, and its login leads to this one.
    await streamEnd(stream);
    expect(await other.userId()).toBeNull();
    await other.signIn(ALICE_DISCORD);
    expect(await other.userId()).toBe(userId);
  });

  test('is not done for a confirmation of something else than what would move', async () => {
    const [current, other] = [await setup.member(ALICE), await setup.member(ALICE_DISCORD)];
    await current.comeBack(await current.leaveFor(ALICE_DISCORD, '/auth/link'));
    const seen = await offerIn(current);
    const late = await other.createWorld();
    expect((await confirm(current, seen)).status).toBe(409);
    expect(await other.userId()).not.toBeNull();

    const now = await offerIn(current);
    expect(now.worlds.map(world => world.worldId)).toEqual([late.worldId]);
    expect((await confirm(current, now)).status).toBe(200);
  });
});

describe('removing a login', () => {
  test('ends the other sessions, and never takes the last one', async () => {
    const browser = await setup.member(ALICE);
    const remove = (login: {issuer: string; subject: string}): Promise<Response> =>
      browser.request('/auth/logins/remove', {method: 'POST', body: login});
    const [first] = await loginsOf(browser);
    expect((await remove(first!)).status).toBe(409);

    await browser.comeBack(await browser.leaveFor(ALICE_DISCORD, '/auth/link'));
    await confirm(browser, await offerIn(browser));
    const elsewhere = setup.browser();
    await elsewhere.signIn(ALICE_DISCORD);

    const bob = await setup.member(BOB);
    expect((await remove((await loginsOf(bob))[0]!)).status).toBe(404);

    expect((await remove({issuer: first!.issuer, subject: ALICE_DISCORD.subject})).status).toBe(200);
    expect(await elsewhere.userId()).toBeNull();
    expect(await browser.userId()).not.toBeNull();
    expect((await remove(first!)).status).toBe(409);
  });
});
