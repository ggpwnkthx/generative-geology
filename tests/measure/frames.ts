#!/usr/bin/env bun
// The processor's side of a frame, on a real main thread: the built viewer in headless Chromium.
//
//   bun tests/measure/frames.ts [--connect ws://...]
//
// It measures what the page's main thread does in a frame, and nothing about the graphics card. A machine
// without one draws with the processor in another process, half a second a picture, which would only
// slow the page down. So every draw is asked for with no triangles in it: the thread makes the same calls
// and uploads the same buffers, and there is nothing to draw. Times are the thread's own, from Chromium's
// trace, so waiting is not counted.
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium, type Page} from 'playwright';
import {DEV_SEED} from '@planet/core';
import {DEVELOPMENT_CALLER, startService} from '@planet/service';
import type {MeshTimes} from './frames-page.ts';
import {option, report, spread, type Spread} from './clock.ts';

const WINDOW = {width: 1920, height: 1080};

/** Steps of the camera while it turns, each a new picture. */
const TURNS = 100;

const VIEWER = resolve(import.meta.dir, '../../src/viewer');
const built = mkdtempSync(join(tmpdir(), 'measure-viewer-'));
const service = startService(
  {host: '127.0.0.1', port: 0, workers: 4, maxQueue: 256, limits: {queuedRequests: 1_000}, planetData: resolve(import.meta.dir, '../fixtures/slice')},
  {holdMs: 20},
);

type TraceEvent = {name: string; ph: string; pid: number; tid: number; ts: number; tdur?: number; dur?: number; args: {data?: {type?: string}}};

/** What the page's main thread did while something went on, by its own clock. */
async function traced(page: Page, what: () => Promise<void>): Promise<{frames: Spread; tasks: Spread; perInterval: Spread; tasksOver4Ms: number; tasksOver50Ms: number; keyPresses: Spread}> {
  await page.context().browser()!.startTracing(page, {categories: ['toplevel', 'disabled-by-default-devtools.timeline', 'devtools.timeline', '__metadata']});
  await what();
  const {traceEvents} = JSON.parse((await page.context().browser()!.stopTracing()).toString('utf8')) as {traceEvents: TraceEvent[]};
  // The page's thread is the main thread of a renderer that ran the most animation frames.
  const frames = traceEvents.filter(event => event.name === 'FireAnimationFrame' && event.ph === 'X');
  const threads = new Map<string, number>();
  for (const {pid, tid} of frames) threads.set(`${pid} ${tid}`, (threads.get(`${pid} ${tid}`) ?? 0) + 1);
  const [main] = [...threads].sort((a, b) => b[1] - a[1])[0] ?? [''];
  const own = (event: TraceEvent): boolean => `${event.pid} ${event.tid}` === main && event.ph === 'X';
  const milliseconds = (event: TraceEvent): number => (event.tdur ?? 0) / 1_000;
  const tasks = traceEvents.filter(event => own(event) && event.name === 'RunTask');
  const work = tasks.map(milliseconds);
  // All the thread's work between the start of one animation frame and the next.
  const starts = frames.filter(own).map(({ts}) => ts).sort((a, b) => a - b);
  const perInterval = starts.slice(1).map(() => 0);
  for (const task of tasks) {
    const next = starts.findIndex(ts => ts > task.ts);
    if (next > 0) perInterval[next - 1]! += milliseconds(task);
  }
  return {
    frames: spread(frames.filter(own).map(milliseconds)),
    tasks: spread(work),
    perInterval: spread(perInterval),
    tasksOver4Ms: work.filter(ms => ms > 4).length,
    tasksOver50Ms: work.filter(ms => ms > 50).length,
    // Of a dig, the part that finds the place under the pointer.
    keyPresses: spread(traceEvents.filter(event => own(event) && event.name === 'EventDispatch' && event.args.data?.type === 'keydown').map(milliseconds)),
  };
}

const build = Bun.spawn([process.execPath, 'x', 'vite', 'build', '--outDir', built, '--emptyOutDir'], {cwd: VIEWER, stdout: 'ignore', stderr: 'inherit'});
const bundling = Bun.build({entrypoints: [resolve(import.meta.dir, 'frames-page.ts')], target: 'browser', format: 'esm', minify: true});
if ((await build.exited) !== 0) throw new Error('the viewer did not build');
const bundle = await bundling;
if (!bundle.success) throw new Error(`the page did not build:\n${bundle.logs.map(String).join('\n')}`);
const script = await bundle.outputs[0]!.text();

/** The viewer, the measuring page and the service on one origin, as the proxy has them. */
const site = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    const {pathname, search} = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      const body = request.method === 'POST' ? await request.text() : null;
      return fetch(`${service.url}${pathname.slice(4)}${search}`, {method: request.method, headers: request.headers, body, signal: request.signal});
    }
    if (pathname === '/measure') return new Response('<!doctype html><script type="module" src="/measure.js"></script>', {headers: {'content-type': 'text/html'}});
    if (pathname === '/measure.js') return new Response(script, {headers: {'content-type': 'text/javascript'}});
    return new Response(Bun.file(join(built, pathname === '/' ? 'index.html' : pathname)));
  },
});

const connect = option('connect', '');
const browser = connect === '' ? await chromium.launch({args: ['--enable-unsafe-swiftshader']}) : await chromium.connect(connect, {exposeNetwork: '<loopback>'});
try {
  const context = await browser.newContext({viewport: WINDOW});
  const measuring = await context.newPage();
  await measuring.goto(`${site.url.href}measure`);
  await measuring.waitForFunction(() => 'measureMeshes' in globalThis);
  const {worldId} = service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id);
  const meshes = await measuring.evaluate(
    id => (globalThis as unknown as {measureMeshes: (worldId: string) => Promise<MeshTimes>}).measureMeshes(id),
    worldId,
  );
  await measuring.close();

  const page = await context.newPage();
  await page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (mode, _count, type, offset) {
      draw.call(this, mode, 0, type, offset);
    };
  });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(error.message));
  // The service has everything by now, so this is the fastest that products can come in.
  const loading = await traced(page, async () => {
    await page.goto(`${site.url.href}?world=${worldId}`);
    await page.waitForFunction(
      () => {
        const text = document.getElementById('overlay')?.textContent ?? '';
        const [, patches, wanted, bricks, all] = /(\d+) of (\d+) patches · (\d+) of (\d+) bricks/.exec(text) ?? [];
        return patches !== undefined && patches === wanted && bricks === all && Number(all) > 0 && !text.includes('still to draw');
      },
      null,
      {timeout: 60_000, polling: 200},
    );
  });
  const view = /(\d+) of \d+ patches · (\d+) of \d+ bricks/.exec((await page.textContent('#overlay')) ?? '');

  // Turning round the caves: every frame is drawn again, and nothing is streamed.
  const turning = await traced(page, async () => {
    const [x, y] = [WINDOW.width / 4, WINDOW.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 0; step < TURNS; step++) await page.mouse.move(x + 2 * step, y + 10 * Math.sin(step / 10));
    await page.mouse.up();
  });

  const digging = await traced(page, async () => {
    for (let dig = 0; dig < 12; dig++) {
      await page.mouse.move(WINDOW.width / 2 + 3 * dig, WINDOW.height / 2);
      await page.keyboard.press('d');
      await page.waitForTimeout(200);
    }
    await page.waitForFunction(() => /\d+ applied · 0 waiting/.test(document.getElementById('overlay')?.textContent ?? ''), null, {timeout: 20_000});
  });
  const digs = Number(/(\d+) applied/.exec((await page.textContent('#overlay')) ?? '')?.[1] ?? 0);
  if (problems.length > 0) throw new Error(`the page failed: ${problems.join('; ')}`);
  if (digs === 0) throw new Error('no dig was applied');
  report({
    browser: `Chromium ${browser.version()}, headless, WebGL by SwiftShader, draws without triangles`,
    window: `${WINDOW.width} × ${WINDOW.height}`,
    view: {patches: Number(view?.[1]), bricks: Number(view?.[2])},
    meshes: {patchMs: spread(meshes.patchMs), brickMs: spread(meshes.brickMs), decodeMs: spread(meshes.decodeMs)},
    loading,
    turning,
    digging: {digs, ...digging},
  });
} finally {
  await browser.close();
  await site.stop(true);
  await service.stop();
  rmSync(built, {recursive: true, force: true});
}
process.exit(0);
