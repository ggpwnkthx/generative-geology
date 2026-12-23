#!/usr/bin/env bun
// Builds the deployable service bundle into dist/service.
//
// The bundle has two entry points: the server and the worker. `bun build` does not follow
// `new Worker(new URL(…, import.meta.url))`, so the worker would be left behind as a TypeScript
// path that does not exist in the output. The plugin below swaps `workers/worker-entry.ts` for the
// same expression with a `.js` extension, and the worker is built as its own entry point beside
// the server. tests/service/service-build.test.ts runs the result and fails if this breaks.
//
// Usage: bun tools/bundle/service.ts [outdir]      (default: dist/service)

import {mkdirSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import type {BunPlugin} from 'bun';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const SERVICE_DIR = join(REPO_ROOT, 'src/service');

export async function buildService(outdir: string): Promise<string[]> {
  rmSync(outdir, {recursive: true, force: true});
  mkdirSync(outdir, {recursive: true});

  const workerEntry: BunPlugin = {
    name: 'service-worker-entry',
    setup(build) {
      build.onLoad({filter: /workers[\\/]worker-entry\.ts$/}, () => ({
        contents: `export const WORKER_ENTRY = new URL('./job-worker.js', import.meta.url);\n`,
        loader: 'ts',
      }));
    },
  };

  const result = await Bun.build({
    entrypoints: [join(SERVICE_DIR, 'main.ts'), join(SERVICE_DIR, 'workers/job-worker.ts')],
    outdir,
    target: 'bun',
    naming: '[name].js',
    plugins: [workerEntry],
  });
  if (!result.success) {
    throw new Error(`service build failed:\n${result.logs.map(log => String(log)).join('\n')}`);
  }
  return result.outputs.map(output => output.path);
}

if (import.meta.main) {
  const outdir = resolve(process.argv[2] ?? join(REPO_ROOT, 'dist/service'));
  const outputs = await buildService(outdir);
  for (const output of outputs) console.log(`built ${output}`);
}
