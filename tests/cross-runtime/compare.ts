#!/usr/bin/env bun
// Compares harness reports from several runtimes, architectures and browsers.
//
// A row must give the same hash on every leg. A missing leg is a failure, so an incomplete matrix
// cannot read as a pass. An unrecognized row is a failure too: a row added to rows.ts has to be
// classified deliberately before it can join the comparison.
//
// Usage: bun tests/cross-runtime/compare.ts [--browsers] <path/to/cross-runtime.json>...
//
// Each file is expected to sit in a directory named cross-runtime-<arch>-<runtime>, which is how
// the CI workflow names its artifacts. That name is checked against the architecture and runtime
// the report itself states, so a mislabelled runner cannot pass as an ARM64 result.
//
// The four Bun and Node legs are always required. The browser legs — Chromium, Firefox and
// WebKit — are compared whenever they are present, and required when --browsers is passed, which
// is what the browser job in CI does. Safari is compared whenever it is present and is never
// required: it exists only on macOS, has no headless mode, and its job runs on a schedule and on
// demand rather than on every push. A Safari report that is present and disagrees still fails.

import {readFileSync} from 'node:fs';
import {basename, dirname} from 'node:path';

type ReportJson = {rt?: unknown; arch?: unknown; rows?: Record<string, unknown>};
type Loaded = {file: string; label: string; json: ReportJson};

const ARCHITECTURES = ['x64', 'arm64'] as const;
const RUNTIMES = ['node', 'bun'] as const;
const BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

type Leg = 'node' | 'bun' | 'chromium' | 'firefox' | 'webkit' | 'safari';

// Every row of the harness must match on every leg. The list is kept here, not read from a report,
// so a row that disappears from the harness is a failure as well.
const MUST_MATCH = [
  'seed-normalize',
  'kernel-vectors',
  'selftest',
  'encoding-vectors',
  'partition-vectors',
  'slice-patches',
  'slice-features',
  'slice-bricks',
  'slice-dug',
  'slice-water',
];

const failures: string[] = [];
const fail = (message: string): void => {
  failures.push(message);
};

const argv = process.argv.slice(2);
const requireBrowsers = argv.includes('--browsers');
const files = argv.filter(argument => !argument.startsWith('--'));
if (files.length === 0) {
  console.error('usage: bun tests/cross-runtime/compare.ts [--browsers] <cross-runtime.json>...');
  process.exit(2);
}

const reports: Loaded[] = files
  .map((file): Loaded | null => {
    let json: ReportJson;
    try {
      json = JSON.parse(readFileSync(file, 'utf8')) as ReportJson;
    } catch (error) {
      fail(`${file}: not readable JSON (${(error as Error).message})`);
      return null;
    }
    const dir = basename(dirname(file));
    const match = /^cross-runtime-(x64|arm64)-(node|bun|chromium|firefox|webkit|safari)$/.exec(dir);
    const label = match ? dir : file;
    if (match === null) {
      fail(`${file}: parent directory "${dir}" is not named cross-runtime-<x64|arm64>-<node|bun|chromium|firefox|webkit|safari>`);
    } else {
      if (json.arch !== match[1]) {
        fail(`${label}: reported arch "${String(json.arch)}" does not match the artifact name`);
      }
      const runtime = match[2] as Leg;
      if (typeof json.rt !== 'string' || !json.rt.startsWith(runtime)) {
        fail(`${label}: reported runtime "${String(json.rt)}" does not match the artifact name`);
      }
    }
    for (const row of MUST_MATCH) {
      if (typeof json.rows?.[row] !== 'string') fail(`${label}: missing required row "${row}"`);
    }
    for (const row of Object.keys(json.rows ?? {})) {
      if (!MUST_MATCH.includes(row)) {
        fail(`${label}: unrecognized row "${row}" — decide whether it must match and add it to MUST_MATCH, or leave it out of the harness`);
      }
    }
    return {file, label, json};
  })
  .filter((report): report is Loaded => report !== null);

const seen = new Set(reports.map(report => report.label));
const required: string[] = [];
for (const arch of ARCHITECTURES) {
  for (const runtime of RUNTIMES) required.push(`cross-runtime-${arch}-${runtime}`);
}
if (requireBrowsers) {
  for (const browser of BROWSERS) required.push(`cross-runtime-x64-${browser}`);
}
for (const label of required) {
  if (!seen.has(label)) fail(`no report for ${label} — the comparison is incomplete`);
}

for (const row of MUST_MATCH) {
  const values = new Map<string, string[]>();
  for (const report of reports) {
    const value = report.json.rows?.[row];
    if (typeof value !== 'string') continue;
    const labels = values.get(value);
    if (labels) labels.push(report.label);
    else values.set(value, [report.label]);
  }
  if (values.size > 1) {
    const detail = [...values.entries()].map(([value, labels]) => `${value} (${labels.join(', ')})`).join(' vs ');
    fail(`"${row}" differs across runtimes: ${detail}`);
  }
}

console.log(`compared ${reports.length} reports: ${reports.map(report => report.label).join(', ')}`);
for (const row of MUST_MATCH) {
  const distinct = new Set(reports.map(report => report.json.rows?.[row]));
  console.log(`  ${distinct.size === 1 ? 'agree ' : 'DIFFER'}  ${row}`);
}

if (failures.length > 0) {
  console.error('');
  console.error(`${failures.length} problem(s):`);
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('');
console.log('every row agrees across all reported runtimes, architectures and browsers');
