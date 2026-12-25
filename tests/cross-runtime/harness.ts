// Prints one JSON report of what the core produces for a fixed set of inputs. Run it under every
// tested runtime and architecture and compare the reports with compare.ts:
//
//   bun  tests/cross-runtime/harness.ts > report.json
//   node tests/cross-runtime/harness.ts > report.json
//
// Node needs no build step: it strips the types natively, and the core's imports carry their .ts
// extension. Node is here as the V8 representative — Bun is JavaScriptCore — so the two disagree
// wherever the platform leaks into a result.
//
// With `--slice` it prints the hash of every product behind the slice's rows instead, to find the one
// that differs.
//
// The rows themselves are built in rows.ts, which uses no platform API at all, so the browser leg
// (browser.ts, through browser-entry.ts) reports exactly the same rows.
import {HARNESS_SEEDS, harnessRows} from './rows.ts';
import {sliceHashes} from './slice.ts';

export {HARNESS_SEEDS};
export type {RowName} from './rows.ts';

export type Report = {
  rt: string;
  arch: string;
  rows: Record<string, string>;
};

export function harnessReport(): Report {
  const bunVersion = (process.versions as unknown as {bun?: string}).bun;
  return {
    rt: bunVersion ? `bun ${bunVersion}` : `node ${process.version}`,
    arch: process.arch,
    rows: harnessRows(),
  };
}

if (import.meta.main) console.log(JSON.stringify(process.argv.includes('--slice') ? sliceHashes() : harnessReport()));
