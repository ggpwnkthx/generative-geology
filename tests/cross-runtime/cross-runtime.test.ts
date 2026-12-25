// The cross-runtime check, as far as one machine can run it: the harness under Bun and under Node
// must agree. Agreement across architectures and in the browsers is the CI job's job; this test
// fails locally when the two engines on this machine disagree.
import {describe, expect, test} from 'bun:test';
import {SELFTEST_HASH} from '@planet/core';
import {resolve} from 'node:path';
import {harnessReport, type Report} from './harness.ts';
import {ROW_NAMES} from './rows.ts';

const HARNESS = resolve(import.meta.dir, 'harness.ts');

/** Runs the harness in an engine, or returns null when the engine is not on PATH. */
async function run(command: string): Promise<Report | null> {
  const path = Bun.which(command);
  if (path === null) return null;
  const child = Bun.spawn([path, HARNESS], {stdout: 'pipe', stderr: 'pipe'});
  const [output, errors, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (status !== 0) throw new Error(`${command} exited with ${status}: ${errors}`);
  return JSON.parse(output) as Report;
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

  // Each engine generates products of the slice, which takes seconds on a busy machine.
  test('Bun and Node agree', async () => {
    const [bun, node] = await Promise.all([run(process.execPath), run('node')]);
    expect(bun?.rt).toStartWith('bun ');
    if (node === null) {
      console.warn('node is not on PATH; only the Bun leg ran. CI runs both on both architectures.');
      return;
    }
    expect(node.rt).toStartWith('node ');
    for (const row of ROW_NAMES) expect(node.rows[row]).toBe(bun!.rows[row]!);
  }, 60_000);
});
