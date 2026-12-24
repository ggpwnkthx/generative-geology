#!/usr/bin/env bun
// The sprint 02 demo, in one command: `bun run demo:02`.
//
// It shows the four things the sprint had to establish, and exits non-zero if any of them is not
// true on this machine:
//
//   1. the startup self-test passes, and a wrong golden hash or a big-endian host would refuse it;
//   2. the kernel produces the same three rows under Bun and under Node;
//   3. no kernel function returns -0, and the documented domain limits hold;
//   4. the forbidden-operation rule finds nothing in src/core, and still fires on a forbidden
//      operation.

import {spawnSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {atan, cbrt, cos, exp, length, log, pow, SELFTEST_HASH, selfTest, sin, tan} from '@planet/core';
import {scanForbiddenOperations} from '../lint/forbidden-ops/index.ts';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const HARNESS = join(REPO_ROOT, 'tests/cross-runtime/harness.ts');

let failed = false;
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  });
}

function rowsFrom(command: string, args: string[]): Record<string, string> | null {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.status !== 0) return null;
  return (JSON.parse(result.stdout) as {rows: Record<string, string>}).rows;
}

console.log('1. startup self-test');
const ready = selfTest();
check(ready.ok, `self-test ${ready.ok ? 'passes' : `fails: ${ready.reason}`} (golden hash ${SELFTEST_HASH})`);
check(!selfTest({expectedHash: '0'.repeat(32)}).ok, 'a runtime whose kernel hashes differently refuses to generate');
check(!selfTest({littleEndian: false}).ok, 'a big-endian host refuses to generate');

console.log('');
console.log('2. the same rows under two engines');
const bunRows = rowsFrom(process.execPath, [HARNESS]);
const nodeRows = rowsFrom('node', [HARNESS]);
if (bunRows === null) {
  check(false, 'the harness runs under Bun');
} else if (nodeRows === null) {
  console.log('skip  node is not on PATH; CI runs both engines on both architectures');
} else {
  for (const row of Object.keys(bunRows)) {
    check(bunRows[row] === nodeRows[row], `${row} agrees: ${bunRows[row]}`);
  }
}

console.log('');
console.log('3. the kernel');
console.log(
  `      sin(0.5) = ${sin(0.5)}, cos(0.5) = ${cos(0.5)}, tan(0.5) = ${tan(0.5)}, atan(0.5) = ${atan(0.5)}`,
);
console.log(`      exp(1) = ${exp(1)}, log(2) = ${log(2)}, pow(2, 10) = ${pow(2, 10)}, cbrt(27) = ${cbrt(27)}`);
console.log(`      length(3, 4) = ${length(3, 4)}`);
check(!Object.is(sin(-0), -0) && !Object.is(cbrt(-0), -0) && !Object.is(atan(-0), -0), 'no kernel function returns -0');
check(sin(1e21) !== sin(1e21), 'an argument past 2^53 gives NaN, not a wrong sine');
check(exp(1000) === Infinity && exp(-1000) === 0, 'exp saturates instead of wrapping');

console.log('');
console.log('4. the forbidden-operation rule');
const findings = sourceFiles(join(REPO_ROOT, 'src/core')).flatMap(file =>
  scanForbiddenOperations(readFileSync(file, 'utf8'), relative(REPO_ROOT, file)),
);
check(findings.length === 0, `src/core uses only allowed operations (${findings.length} findings)`);
const probe = scanForbiddenOperations(`export const value = Math.sin(x) ** 2;\n`, 'src/core/fixture.ts');
check(probe.length === 2, `the rule still fires on Math.sin and ** (${probe.length} findings)`);

console.log('');
if (failed) {
  console.error('the sprint 02 demo found a problem');
  process.exitCode = 1;
} else {
  console.log('the sprint 02 demo passed');
}
