#!/usr/bin/env bun
// Runs the cross-runtime harness in real Safari.
//
//   bun tests/cross-runtime/safari.ts --arch arm64 --out out
//
// Safari needs macOS: `sudo safaridriver --enable` once, then `safaridriver -p 4445` running. This
// script bundles the same browser entry the Playwright legs use, serves it from a loopback server,
// opens a WebDriver session on Safari, navigates to that page and asks the page for its report.
//
// The report is written to <out>/cross-runtime-<arch>-safari/cross-runtime.json, which is the
// layout compare.ts expects. Safari is never a required leg: the job that runs this is scheduled
// and manual, because a macOS runner is expensive and Safari has no headless mode.

import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {BrowserReport} from './browser-entry.ts';
import {bundleBrowserEntry} from './bundle.ts';
import {endSession, executeAsync, navigate, startSession, WebDriverError} from './webdriver.ts';

const DEFAULT_DRIVER = 'http://127.0.0.1:4445';

const PAGE =
  '<!doctype html><html><head><meta charset="utf-8"><title>cross-runtime</title></head>' +
  '<body><script type="module" src="/harness.js"></script></body></html>';

/**
 * Runs in the page: waits for the bundle to define the entry point, then calls it.
 *
 * The wait is an asynchronous WebDriver script, because the module has not necessarily executed by
 * the time the navigation returns, and a synchronous script would race it.
 */
const WAIT_AND_REPORT = `
  const arch = arguments[0];
  const rt = arguments[1];
  const done = arguments[arguments.length - 1];
  const deadline = Date.now() + 20000;
  (function poll() {
    const scope = globalThis;
    if (typeof scope.__harnessReport === 'function') {
      done(scope.__harnessReport(arch, rt));
    } else if (Date.now() > deadline) {
      done({error: 'the harness bundle did not load in the page'});
    } else {
      setTimeout(poll, 50);
    }
  })();
`;

type Options = {driver: string; arch: string; out: string | null};

function parse(argv: string[]): Options {
  const options: Options = {driver: DEFAULT_DRIVER, arch: process.arch, out: null};
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i]!;
    if (argument === '--driver' && argv[i + 1] !== undefined) {
      options.driver = argv[++i]!;
    } else if (argument === '--arch' && argv[i + 1] !== undefined) {
      options.arch = argv[++i]!;
    } else if (argument === '--out' && argv[i + 1] !== undefined) {
      options.out = resolve(argv[++i]!);
    } else {
      console.error('usage: bun tests/cross-runtime/safari.ts [--driver <url>] [--arch <arch>] [--out <dir>]');
      process.exit(2);
    }
  }
  return options;
}

const options = parse(process.argv.slice(2));
const script = await bundleBrowserEntry();

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const {pathname} = new URL(request.url);
    if (pathname === '/') return new Response(PAGE, {headers: {'content-type': 'text/html; charset=utf-8'}});
    if (pathname === '/harness.js') {
      return new Response(script, {headers: {'content-type': 'text/javascript; charset=utf-8'}});
    }
    return new Response('not found', {status: 404});
  },
});

let sessionId: string | null = null;
try {
  const session = await startSession(options.driver, 'safari');
  sessionId = session.sessionId;
  const version = session.capabilities['browserVersion'];
  const rt = `safari ${typeof version === 'string' ? version : 'unknown version'}`;

  await navigate(options.driver, sessionId, `http://127.0.0.1:${server.port}/`);
  const result = await executeAsync<BrowserReport | {error: string}>(
    options.driver,
    sessionId,
    WAIT_AND_REPORT,
    [options.arch, rt],
  );
  if ('error' in result) throw new Error(result.error);
  const report = result;

  if (options.out === null) {
    console.log(JSON.stringify(report));
  } else {
    const dir = join(options.out, `cross-runtime-${options.arch}-safari`);
    mkdirSync(dir, {recursive: true});
    const path = join(dir, 'cross-runtime.json');
    writeFileSync(path, `${JSON.stringify(report)}\n`);
    console.log(`safari: ${report.rt} on ${report.arch} -> ${path}`);
  }
} catch (error) {
  const message = error instanceof WebDriverError ? error.message : (error as Error).message;
  console.error(`safari leg failed: ${message}`);
  process.exitCode = 1;
} finally {
  if (sessionId !== null) {
    try {
      await endSession(options.driver, sessionId);
    } catch (error) {
      console.error(`could not close the Safari session: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
  await server.stop(true);
}
