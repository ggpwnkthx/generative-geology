#!/usr/bin/env bun
// Runs the edit queue's browser parts in a real browser: IndexedDB, Web Locks and the channel
// between tabs, none of which Bun has.
//
//   bun tests/client/edit-storage-browser.ts [--browser chromium|firefox|webkit] [--connect ws://...]
//
// `--connect` uses a Playwright server instead of a local browser, for a machine that cannot launch
// one. It runs the rules of edit-storage-rules.ts on IndexedDB, and then opens two tabs on a real
// service: both dig, the one that sends is killed in the middle, and the service's log must hold
// every dig once. It exits with an error when anything fails or no browser starts.
import {resolve} from 'node:path';
import {chromium, firefox, webkit, type BrowserType, type Page} from 'playwright';
import {DEV_SEED} from '@planet/core';
import {DEVELOPMENT_CALLER, startService} from '@planet/service';
import type {editPage} from './edit-storage-page.ts';
import {digNumber, PLANET_DATA} from '../service/digging.ts';

const BROWSERS: Record<string, BrowserType> = {chromium, firefox, webkit};

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

const name = option('--browser') ?? 'chromium';
const connect = option('--connect');
const browserType = BROWSERS[name];
if (browserType === undefined) throw new Error(`unknown browser "${name}"`);

const built = await Bun.build({
  entrypoints: [resolve(import.meta.dir, 'edit-storage-page.ts')],
  target: 'browser',
  format: 'esm',
});
if (!built.success) throw new Error(`browser bundle failed:\n${built.logs.map(String).join('\n')}`);
const script = await built.outputs[0]!.text();

const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 64, planetData: PLANET_DATA}, {holdMs: 50});
const {worldId} = service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id);
/** The page and the service on one origin, as the proxy has them. */
const site = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const {pathname} = new URL(request.url);
    if (pathname === '/') {
      return new Response('<!doctype html><script type="module" src="/page.js"></script>', {
        headers: {'content-type': 'text/html'},
      });
    }
    if (pathname === '/page.js') return new Response(script, {headers: {'content-type': 'text/javascript'}});
    const body = request.method === 'POST' ? await request.text() : null;
    // Slow enough that the tab that sends dies with edits on their way.
    if (pathname === '/edits') await Bun.sleep(30);
    return fetch(`${service.url}${pathname}`, {method: request.method, headers: {'content-type': 'application/json'}, body});
  },
});

type Scope = typeof globalThis & {editPage: typeof editPage};

const browser =
  connect === undefined ? await browserType.launch() : await browserType.connect(connect, {exposeNetwork: '<loopback>'});
try {
  const context = await browser.newContext();
  const open = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on('pageerror', error => console.error(`page error: ${error.message}`));
    await page.goto(site.url.href);
    await page.waitForFunction(() => 'editPage' in globalThis);
    return page;
  };

  const failures = await (await open()).evaluate(() => (globalThis as unknown as Scope).editPage.checkRules());
  for (const failure of failures) console.error(failure);
  if (failures.length > 0) throw new Error(`${failures.length} storage rule(s) failed in ${name}`);

  const [left, right] = [await open(), await open()];
  for (const page of [left, right]) {
    await page.evaluate(id => (globalThis as unknown as Scope).editPage.openQueue(id), worldId);
  }
  const dig = (page: Page, from: number): Promise<void> =>
    page.evaluate(first => (globalThis as unknown as Scope).editPage.dig(first, 15), from);
  await Promise.all([dig(left, 1), dig(right, 101)]);
  const log = (): number[] =>
    service.worlds
      .state(worldId)
      .edits.digs.map(digNumber);
  // In the middle: some are in the world and others are not.
  const deadline = performance.now() + 10_000;
  while (log().length === 0 && performance.now() < deadline) await Bun.sleep(1);
  const before = log().length;
  if (before === 0 || before === 30) throw new Error(`the tab was to be closed in the middle, not after ${before} digs`);
  await left.close();
  await right.waitForFunction(() => (globalThis as unknown as Scope).editPage.waiting() === 0, null, {timeout: 20_000});

  const digs = log();
  const expected = [...Array(15).keys()].flatMap(n => [n + 1, n + 101]).sort((a, b) => a - b);
  if (JSON.stringify([...digs].sort((a, b) => a - b)) !== JSON.stringify(expected)) {
    throw new Error(`the world holds ${digs.join(', ')}`);
  }
  for (const own of [digs.filter(n => n < 100), digs.filter(n => n > 100)]) {
    if (own.some((n, index) => index > 0 && n < own[index - 1]!)) throw new Error(`out of order: ${own.join(', ')}`);
  }
  if (before === digs.length) throw new Error('the sending tab had nothing left when it closed, so nothing was shown');
  console.log(
    `${name} ${browser.version()}: every storage rule holds; two tabs made ${digs.length} digs, ` +
      `one closed after ${before} were applied, and the world holds each once and in order`,
  );
} finally {
  await browser.close();
  await site.stop(true);
  await service.stop();
}
