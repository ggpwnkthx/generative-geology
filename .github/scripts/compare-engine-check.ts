#!/usr/bin/env bun
// Compares engine-check.ts output from several runtimes and architectures.
//
// Only the operations on the numeric-policy allowlist (BUILD_PLAN.md, "Determinism and
// persistence") must agree bit for bit. The forbidden Math.* rows are informational: they are
// expected to differ between engines, and that is why they are forbidden.
//
// An unrecognized row is a failure, so a row added to tests/cross-runtime/engine-check.ts cannot join the
// comparison until someone decides deliberately whether it must match. This mirrors the
// fail-closed Math allowlist the lint rule enforces in sprint 02.
//
// Usage: bun compare-engine-check.ts <path/to/engine-check.json>...
// Each file is expected to sit in a directory named engine-check-<arch>-<runtime>, which is how
// the CI workflow names its artifacts. That name is checked against the arch and runtime the
// script itself reports, so a mislabelled runner cannot pass as an ARM64 result.
//
// Type annotations are erasable only, so this file also runs under Node's native type stripping.

import {readFileSync} from 'node:fs';
import {basename, dirname} from 'node:path';

type EdgeRow = {hash: string; nans: number};
type ReportJson = {
  rt?: unknown;
  arch?: unknown;
  err?: unknown;
  edge?: Record<string, EdgeRow>;
  [key: string]: unknown;
};
type Loaded = {file: string; label: string; json: ReportJson};

// Rows of the finite-input table that use only allowed operations.
const MUST_MATCH = [
  'arithmetic + sqrt',
  'own sine',
  'Math.fround',
  'Math.imul',
  'Math.floor',
  'Math.abs',
  'modulo, positive divisor',
  'modulo, negative divisor',
  'signed zero (a*0)',
];

// Rows of the extreme-argument table. Every row there is on the allowlist; each value is
// {hash, nans} and both parts must agree.
const EDGE_MUST_MATCH = [
  'arithmetic + sqrt',
  'own sine',
  'Math.sqrt',
  'Math.fround',
  'Math.imul',
  'Math.floor',
  'Math.abs',
  'modulo, positive divisor',
  'modulo, negative divisor',
  'signed zero (a*0)',
];

// Rows the harness records for information only. Every one of these is forbidden in generation
// code by the numeric policy, so disagreement between engines is the expected result and never
// fails the check. `Math.pow` sits here too: the engines happen to agree on it today, but it is
// forbidden by name and must not become a dependency of the determinism guarantee.
const INFORMATIONAL = [
  'Math.sin',
  'Math.cos',
  'Math.tan',
  'Math.atan',
  'Math.exp',
  'Math.sinh',
  'Math.cbrt',
  'Math.pow',
  'Math.atan2',
  'Math.hypot',
  'Math.log',
];

// Top-level keys that are not hashed results and are never compared.
const TOP_LEVEL_META = new Set(['rt', 'arch', 'err', 'edge']);

const failures: string[] = [];
const fail = (message: string): void => {
  failures.push(message);
};

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: bun compare-engine-check.ts <engine-check.json>...');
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
    const match = /^engine-check-(x64|arm64)-(node|bun)$/.exec(dir);
    const label = match ? dir : file;
    if (!match) fail(`${file}: parent directory "${dir}" is not named engine-check-<x64|arm64>-<node|bun>`);
    if (match && json.arch !== match[1]) {
      fail(`${label}: reported arch "${String(json.arch)}" does not match the artifact name`);
    }
    if (match && typeof json.rt === 'string' && !json.rt.startsWith(match[2]!)) {
      fail(`${label}: reported runtime "${json.rt}" does not match the artifact name`);
    }
    for (const key of MUST_MATCH) {
      if (typeof json[key] !== 'string') fail(`${label}: missing required row "${key}"`);
    }
    for (const key of EDGE_MUST_MATCH) {
      const value = json.edge?.[key];
      if (typeof value?.hash !== 'string' || typeof value?.nans !== 'number') {
        fail(`${label}: missing or malformed edge row "${key}"`);
      }
    }
    for (const key of Object.keys(json)) {
      if (!TOP_LEVEL_META.has(key) && !MUST_MATCH.includes(key) && !INFORMATIONAL.includes(key)) {
        fail(`${label}: unrecognized row "${key}" — decide whether it must match and add it to MUST_MATCH or INFORMATIONAL, or leave it out of the harness`);
      }
    }
    for (const key of Object.keys(json.edge ?? {})) {
      if (!EDGE_MUST_MATCH.includes(key)) {
        fail(`${label}: unrecognized edge row "${key}" — decide whether it must match and add it to EDGE_MUST_MATCH or leave it out of the harness`);
      }
    }
    return {file, label, json};
  })
  .filter((report): report is Loaded => report !== null);

// A missing leg must not read as a pass: the point of this check is the cross-runtime,
// cross-architecture agreement.
const seen = new Set(reports.map(r => r.label));
for (const arch of ['x64', 'arm64']) {
  for (const runtime of ['node', 'bun']) {
    if (!seen.has(`engine-check-${arch}-${runtime}`)) {
      fail(`no report for ${arch} on ${runtime} — the comparison is incomplete`);
    }
  }
}

const readTop = (report: Loaded, key: string): string | undefined => {
  const value = report.json[key];
  return typeof value === 'string' ? value : undefined;
};

const readEdge = (report: Loaded, key: string): string | undefined => {
  const value = report.json.edge?.[key];
  if (typeof value?.hash !== 'string' || typeof value?.nans !== 'number') return undefined;
  return `${value.hash} nans=${value.nans}`;
};

const compare = (rows: readonly string[], read: (report: Loaded, key: string) => string | undefined): void => {
  for (const key of rows) {
    const values = new Map<string, string[]>();
    for (const report of reports) {
      const value = read(report, key);
      if (value === undefined) continue;
      const labels = values.get(value);
      if (labels) labels.push(report.label);
      else values.set(value, [report.label]);
    }
    if (values.size > 1) {
      const detail = [...values.entries()].map(([value, labels]) => `${value} (${labels.join(', ')})`).join(' vs ');
      fail(`"${key}" differs across runtimes: ${detail}`);
    }
  }
};

const distinctCount = (values: (string | undefined)[]): number =>
  new Set(values.filter((v): v is string => v !== undefined)).size;

if (reports.length > 0) {
  compare(MUST_MATCH, readTop);
  compare(EDGE_MUST_MATCH, readEdge);
}

console.log(`compared ${reports.length} reports: ${reports.map(r => r.label).join(', ')}`);
console.log('');
console.log('allowed operations (must agree):');
for (const key of MUST_MATCH) {
  const count = distinctCount(reports.map(r => readTop(r, key)));
  console.log(`  ${count === 1 ? 'agree ' : 'DIFFER'}  ${key}`);
}
console.log('allowed operations, extreme arguments (must agree):');
for (const key of EDGE_MUST_MATCH) {
  const count = distinctCount(reports.map(r => readEdge(r, key)));
  console.log(`  ${count === 1 ? 'agree ' : 'DIFFER'}  ${key}`);
}

// Informational only: these rows are forbidden in generation code, so disagreement is the
// expected result and never fails the check.
const informational = INFORMATIONAL.filter(key => reports.some(r => r.json[key] !== undefined));
if (informational.length > 0) {
  console.log('forbidden operations (informational, expected to differ):');
  for (const key of informational) {
    const count = distinctCount(reports.map(r => readTop(r, key)));
    console.log(`  ${count === 1 ? 'same  ' : 'differ'}  ${key}`);
  }
}

if (failures.length > 0) {
  console.error('');
  console.error(`${failures.length} problem(s):`);
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('');
console.log('every allowed operation agrees across all reported runtimes and architectures');
