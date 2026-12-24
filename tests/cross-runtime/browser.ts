#!/usr/bin/env bun
// Runs the cross-runtime harness in browsers and writes one report per browser.
//
//   bun tests/cross-runtime/browser.ts --browsers chromium,firefox,webkit --arch x64 --out out
//
// Each report is written to <out>/cross-runtime-<arch>-<browser>/cross-runtime.json, which is the
// layout compare.ts expects. A browser that cannot be launched is an error: a leg that silently
// does not run would read as a pass.
//
// Playwright is a development dependency of the test workspace; its browsers are installed with
// `bunx playwright install --with-deps`. WebKit is the engine Safari is built on, and it is the
// closest a Linux machine gets to Safari — it is not Safari, and a report from it must not be
// read as one.

import {mkdirSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {chromium, firefox, webkit, type BrowserType} from 'playwright';
import type {BrowserReport} from './browser-entry.ts';
import {bundleBrowserEntry} from './bundle.ts';

const BROWSERS: Record<string, BrowserType> = {chromium, firefox, webkit};

type Options = {browsers: string[]; arch: string; out: string | null};

function parse(argv: string[]): Options {
  const options: Options = {browsers: ['chromium', 'firefox', 'webkit'], arch: process.arch, out: null};
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i]!;
    if (argument === '--browsers' && argv[i + 1] !== undefined) {
      options.browsers = argv[++i]!.split(',').map(name => name.trim()).filter(name => name.length > 0);
    } else if (argument === '--arch' && argv[i + 1] !== undefined) {
      options.arch = argv[++i]!;
    } else if (argument === '--out' && argv[i + 1] !== undefined) {
      options.out = resolve(argv[++i]!);
    } else {
      console.error('usage: bun tests/cross-runtime/browser.ts [--browsers a,b,c] [--arch <arch>] [--out <dir>]');
      process.exit(2);
    }
  }
  return options;
}

async function runOne(name: string, script: string, arch: string): Promise<BrowserReport> {
  const browserType = BROWSERS[name];
  if (browserType === undefined) {
    throw new Error(`unknown browser "${name}" — expected one of ${Object.keys(BROWSERS).join(', ')}`);
  }
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    await page.addScriptTag({content: script, type: 'module'});
    const report = await page.evaluate(
      ([pageArch, rt]) => {
        const scope = globalThis as unknown as {
          __harnessReport?: (arch: string, runtime: string) => BrowserReport;
        };
        if (scope.__harnessReport === undefined) throw new Error('the harness did not load in the page');
        return scope.__harnessReport(pageArch as string, rt as string);
      },
      [arch, `${name} ${browser.version()}`],
    );
    return report;
  } finally {
    await browser.close();
  }
}

const options = parse(process.argv.slice(2));
const script = await bundleBrowserEntry();
const failures: string[] = [];

for (const name of options.browsers) {
  try {
    const report = await runOne(name, script, options.arch);
    if (options.out === null) {
      console.log(JSON.stringify(report));
    } else {
      const dir = join(options.out, `cross-runtime-${options.arch}-${name}`);
      mkdirSync(dir, {recursive: true});
      const path = join(dir, 'cross-runtime.json');
      writeFileSync(path, `${JSON.stringify(report)}\n`);
      console.log(`${name}: ${report.rt} on ${report.arch} -> ${path}`);
    }
  } catch (error) {
    failures.push(`${name}: ${(error as Error).message}`);
  }
}

if (failures.length > 0) {
  console.error(`${failures.length} browser leg(s) did not run:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
