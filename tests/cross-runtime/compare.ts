#!/usr/bin/env bun
// Compares harness reports from several runtimes and architectures.
//
// A row must give the same hash on every leg. A missing leg is a failure, so an incomplete matrix
// cannot read as a pass. An unrecognized row is a failure too: a row added to harness.ts has to be
// classified deliberately before it can join the comparison.
//
// Usage: bun tests/cross-runtime/compare.ts <path/to/cross-runtime.json>...
// Each file is expected to sit in a directory named cross-runtime-<arch>-<runtime>, which is how
// the CI workflow names its artifacts. That name is checked against the architecture and runtime
// the report itself states, so a mislabelled runner cannot pass as an ARM64 result.

import {readFileSync} from 'node:fs';
import {basename, dirname} from 'node:path';

type ReportJson = {rt?: unknown; arch?: unknown; rows?: Record<string, unknown>};
type Loaded = {file: string; label: string; json: ReportJson};

const ARCHITECTURES = ['x64', 'arm64'];
const RUNTIMES = ['node', 'bun'];

// Every row of the harness must match on every leg. The list is kept here, not read from a report,
// so a row that disappears from the harness is a failure as well.
const MUST_MATCH = ['seed-normalize'];

const failures: string[] = [];
const fail = (message: string): void => {
  failures.push(message);
};

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: bun tests/cross-runtime/compare.ts <cross-runtime.json>...');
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
    const match = /^cross-runtime-(x64|arm64)-(node|bun)$/.exec(dir);
    const label = match ? dir : file;
    if (match === null) {
      fail(`${file}: parent directory "${dir}" is not named cross-runtime-<x64|arm64>-<node|bun>`);
    } else {
      if (json.arch !== match[1]) {
        fail(`${label}: reported arch "${String(json.arch)}" does not match the artifact name`);
      }
      if (typeof json.rt !== 'string' || !json.rt.startsWith(match[2]!)) {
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
for (const arch of ARCHITECTURES) {
  for (const runtime of RUNTIMES) {
    if (!seen.has(`cross-runtime-${arch}-${runtime}`)) {
      fail(`no report for ${arch} on ${runtime} — the comparison is incomplete`);
    }
  }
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
console.log('every row agrees across all reported runtimes and architectures');
