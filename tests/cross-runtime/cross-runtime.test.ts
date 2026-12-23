// The cross-runtime check, as far as one machine can run it: the harness under Bun and under Node
// must agree. Agreement across architectures is the CI job's job; this test fails locally when
// the two engines on this machine disagree.
import {describe, expect, test} from 'bun:test';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {harnessReport, type Report} from './harness.ts';

const HARNESS = resolve(import.meta.dir, 'harness.ts');

function run(command: string, args: string[]): {report?: Report; error?: Error} {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.error) return {error: result.error as Error};
  if (result.status !== 0) throw new Error(`${command} exited with ${String(result.status)}: ${result.stderr}`);
  return {report: JSON.parse(result.stdout) as Report};
}

describe('cross-runtime harness', () => {
  test('the harness reports the core’s seed normalization', () => {
    const report = harnessReport();
    expect(report.rt).toStartWith('bun ');
    expect(Object.keys(report.rows)).toEqual(['seed-normalize']);
    expect(report.rows['seed-normalize']).toMatch(/^[0-9a-f]{64}$/);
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
    expect(node.report?.rows['seed-normalize']).toBe(bun.report?.rows['seed-normalize']);
  });
});
