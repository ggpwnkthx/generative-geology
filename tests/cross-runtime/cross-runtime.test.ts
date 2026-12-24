// The cross-runtime check, as far as one machine can run it: the harness under Bun and under Node
// must agree. Agreement across architectures and in the browsers is the CI job's job; this test
// fails locally when the two engines on this machine disagree.
import {describe, expect, test} from 'bun:test';
import {SELFTEST_HASH} from '@planet/core';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {harnessReport, type Report} from './harness.ts';
import {ROW_NAMES} from './rows.ts';

const HARNESS = resolve(import.meta.dir, 'harness.ts');

function run(command: string, args: string[]): {report?: Report; error?: Error} {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.error) return {error: result.error as Error};
  if (result.status !== 0) throw new Error(`${command} exited with ${String(result.status)}: ${result.stderr}`);
  return {report: JSON.parse(result.stdout) as Report};
}

describe('cross-runtime harness', () => {
  test('the harness reports every classified row', () => {
    const report = harnessReport();
    expect(report.rt).toStartWith('bun ');
    expect(Object.keys(report.rows)).toEqual([...ROW_NAMES]);
    for (const row of ROW_NAMES) {
      expect(report.rows[row]).toMatch(row === 'selftest' ? /^[0-9a-f]{32}$/ : /^[0-9a-f]{64}$/);
    }
  });

  test('the self-test row is the golden hash the core refuses to generate without', () => {
    expect(harnessReport().rows['selftest']).toBe(SELFTEST_HASH);
  });

  test('Bun and Node agree', () => {
    const bun = run(process.execPath, [HARNESS]);
    expect(bun.report?.rt).toStartWith('bun ');

    const node = run('node', [HARNESS]);
    if (node.error !== undefined) {
      console.warn('node is not on PATH; only the Bun leg ran. CI runs both on both architectures.');
      return;
    }
    expect(node.report?.rt).toStartWith('node ');
    for (const row of ROW_NAMES) {
      expect(node.report?.rows[row]).toBe(bun.report?.rows[row]);
    }
  });
});
