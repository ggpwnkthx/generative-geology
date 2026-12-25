// Nobody without an invitation gets an account or starts generation, and a code works once.
import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import {mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DEV_SEED} from '@planet/core';
import {HEADERS, PROTOCOL_VERSION} from '@planet/protocol';
import {CLIENT_SECRET, FakeIssuer} from './fake-issuer.ts';
import {ALICE, ATTEMPT, BOB, dig, ORIGIN, patchKey, Setup} from './harness.ts';

const MAIN = resolve(import.meta.dir, '../../src/service/main.ts');

let setup: Setup;
beforeEach(() => {
  setup = new Setup();
});
afterEach(() => setup.stop());

describe('an account', () => {
  test('is not created without an invitation, or with one that is not good', async () => {
    const expired = setup.service.signIn!.invitations.create(1).code;
    await Bun.sleep(5);
    for (const invitation of [undefined, 'made-up', expired]) {
      const browser = setup.browser();
      expect((await browser.signIn(ALICE, invitation)).status).toBe(403);
      expect(await browser.userId()).toBeNull();
    }
    expect(setup.service.signIn!.accounts.findLogin(setup.issuer.url, ALICE.subject)).toBeNull();
  });

  test('is created once per invitation', async () => {
    const invitation = setup.invitation();
    expect((await setup.browser().signIn(ALICE, invitation)).status).toBe(303);
    expect((await setup.browser().signIn(BOB, invitation)).status).toBe(403);
  });

  test('is created once per invitation when two people use it at the same moment', async () => {
    // Neither token is answered until both have been asked for, so the two callbacks overlap.
    let arrived = 0;
    const both = Promise.withResolvers<void>();
    setup.issuer.beforeToken = () => {
      if (++arrived === 2) both.resolve();
      return both.promise;
    };
    const invitation = setup.invitation();
    const responses = await Promise.all([ALICE, BOB].map(person => setup.browser().signIn(person, invitation)));
    expect(arrived).toBe(2);
    expect(responses.map(response => response.status).sort()).toEqual([303, 403]);
  });

  test('that exists does not use an invitation up', async () => {
    await setup.member(ALICE);
    const invitation = setup.invitation();
    expect((await setup.browser().signIn(ALICE, invitation)).status).toBe(303);
    expect((await setup.browser().signIn(BOB, invitation)).status).toBe(303);
  });
});

describe('someone who is not signed in', () => {
  test('gets the same refusal everywhere, and nothing is generated for them', async () => {
    const world = await (await setup.member(ALICE)).createWorld();
    let runs = 0;
    const {pool} = setup.service;
    const run = pool.run.bind(pool);
    pool.run = ((...args: Parameters<typeof run>) => {
      runs++;
      return run(...args);
    }) as typeof pool.run;

    const anonymous = setup.browser();
    const requests: Parameters<typeof anonymous.request>[] = [
      ['/jobs', {method: 'POST', body: {kind: 'placeholder.checksum', samples: 10}}],
      ['/worlds', {method: 'POST', body: {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}}],
      ['/edits', {method: 'POST', body: dig(world.worldId)}],
      [`/products?key=${encodeURIComponent(patchKey(world))}`, {headers: {[HEADERS.worldId]: world.worldId}}],
      [`/events?worldId=${world.worldId}`],
      [`/worlds/${world.worldId}`],
      [`/worlds/${world.worldId}`, {method: 'DELETE'}],
      [`/worlds/${world.worldId}/export`],
      ['/worlds/nope'],
      ['/auth/logins'],
      ['/auth/link', {method: 'POST'}],
    ];
    for (const forged of [false, true]) {
      if (forged) anonymous.cookies.set('__Host-planet-session', 'made-up');
      for (const request of requests) {
        const response = await anonymous.request(...request);
        expect([request[0], response.status]).toEqual([request[0], 401]);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(await response.text()).not.toContain(world.worldId);
      }
    }
    expect(runs).toBe(0);
    expect(setup.service.worlds.size).toBe(1);
  });
});

describe('secrets', () => {
  test('are not logged, in a sign-in that works or in one that fails, nor put in cookies or answers', async () => {
    const lines: string[] = [];
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
    const originals = methods.map(method => console[method]);
    for (const method of methods) console[method] = (...args) => void lines.push(Bun.inspect(args));
    const invitations = [setup.invitation(), setup.invitation()];
    const browser = setup.browser();
    let seen = '';
    try {
      setup.issuer.forgery = {foreignKey: true};
      seen += Bun.inspect(await browser.signIn(ALICE, invitations[0]));
      setup.issuer.forgery = {};
      seen += Bun.inspect(await browser.signIn(ALICE, invitations[1]));
      seen += await (await browser.request('/auth/logins')).text();
    } finally {
      methods.forEach((method, index) => (console[method] = originals[index]!));
    }
    // The refusal is logged, or this would prove nothing.
    expect(lines.join('\n')).toContain('the login was refused');
    seen += [...browser.cookies].join();
    const tokens = setup.issuer.secrets.filter(secret => !seen.includes(`code=${secret}`));
    for (const secret of [...tokens, ...invitations]) expect(seen).not.toContain(secret);
    for (const secret of [...setup.issuer.secrets, ...invitations, ...browser.cookies.values()]) {
      expect(lines.join('\n')).not.toContain(secret);
    }
    expect(browser.cookies.has(ATTEMPT)).toBe(false);
  });
});

describe('the operator', () => {
  test('creates an invitation with a command; the code reaches their terminal and not the service log', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'operator-'));
    const socket = join(directory, 'operator.sock');
    const issuer = new FakeIssuer();
    const env = {
      ...process.env,
      PGS_PORT: '0',
      PGS_WORKERS: '1',
      PGS_OIDC_ISSUER: issuer.url,
      PGS_OIDC_CLIENT_SECRET: CLIENT_SECRET,
      PGS_PUBLIC_ORIGIN: ORIGIN,
      PGS_OPERATOR_SOCKET: socket,
    };
    const service = Bun.spawn({cmd: [process.execPath, MAIN], env, stdout: 'pipe', stderr: 'pipe'});
    try {
      let log = '';
      const decoder = new TextDecoder();
      const reader = service.stdout.getReader();
      while (!log.includes('POST ') || !log.includes('/jobs')) {
        const {value, done} = await reader.read();
        if (done) throw new Error(`the service stopped: ${log}${await new Response(service.stderr).text()}`);
        log += decoder.decode(value, {stream: true});
      }
      const url = /service listening on (\S+)/.exec(log)![1]!;
      expect(statSync(socket).mode & 0o777).toBe(0o600);

      const invite = async (...args: string[]): Promise<{code: string; exit: number}> => {
        const command = Bun.spawn({cmd: [process.execPath, MAIN, 'invite', ...args], env, stdout: 'pipe', stderr: 'pipe'});
        return {code: (await new Response(command.stdout).text()).trim(), exit: await command.exited};
      };
      const [good, bad] = await Promise.all([invite('24'), invite('-1')]);
      expect(good).toEqual({code: expect.stringMatching(/^[\w-]{43}$/), exit: 0});
      expect(bad).toEqual({code: '', exit: 1});

      // The code is a real one: it creates an account.
      const login = await fetch(`${url}/auth/login`, {
        method: 'POST',
        headers: {origin: ORIGIN, 'x-planet-request': '1'},
        body: JSON.stringify({invitation: good.code}),
      });
      const back = issuer.authorize(((await login.json()) as {redirect: string}).redirect, ALICE);
      const cookie = login.headers.getSetCookie()[0]!.split(';')[0]!;
      const done = await fetch(url + back.slice(ORIGIN.length), {redirect: 'manual', headers: {cookie}});
      expect(done.status).toBe(303);

      service.kill('SIGTERM');
      for (;;) {
        const {value, done: ended} = await reader.read();
        if (ended) break;
        log += decoder.decode(value, {stream: true});
      }
      log += await new Response(service.stderr).text();
      for (const secret of [good.code, ...issuer.secrets]) expect(log).not.toContain(secret);
    } finally {
      service.kill('SIGKILL');
      await Promise.all([service.exited, issuer.stop()]);
      rmSync(directory, {recursive: true, force: true});
    }
  }, 20_000);
});
