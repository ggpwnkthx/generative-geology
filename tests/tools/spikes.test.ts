import {describe, expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

// Sprint 05's spikes stay in the repository only until their ARM64 run is recorded. Until then
// these tests hold them to "non-shipping": nothing depends on them, and they still run. Delete
// this file with the spikes.

const REPO_ROOT = resolve(import.meta.dir, '../..');

function files(pattern: string): string[] {
  return [...new Bun.Glob(pattern).scanSync({cwd: REPO_ROOT, dot: true})]
    .filter(file => !file.includes('node_modules/') && !file.includes('dist/') && !file.startsWith('.git/'))
    .sort();
}

describe('the sprint 05 spikes', () => {
  test('nothing outside spikes/ imports them', () => {
    const importers = files('**/*.{ts,js,html}')
      .filter(file => !file.startsWith('spikes/'))
      .filter(file => /(?:from|import|import\(|src=)\s*['"][^'"]*\bspikes\//.test(readFileSync(join(REPO_ROOT, file), 'utf8')));
    expect(importers).toEqual([]);
  });

  test('no workspace, script or tsconfig of the repository includes them', () => {
    const configs = files('**/{package,tsconfig,tsconfig.base}.json').filter(file => !file.startsWith('spikes/'));
    expect(configs.length).toBeGreaterThan(10);
    expect(configs.filter(file => readFileSync(join(REPO_ROOT, file), 'utf8').includes('spikes'))).toEqual([]);
    expect(files('spikes/**/{package.json,*.test.ts}')).toEqual([]);
  });

  test('every source file says that it does not ship', () => {
    const sources = files('spikes/**/*.ts');
    expect(sources.length).toBeGreaterThan(5);
    expect(sources.filter(file => !readFileSync(join(REPO_ROOT, file), 'utf8').includes('NON-SHIPPING SPIKE CODE'))).toEqual([]);
  });

  test('a smoke run of every configuration finishes, repeats its snapshot and balances its sediment', async () => {
    const out = mkdtempSync(join(tmpdir(), 'spikes-'));
    try {
      const child = Bun.spawn([process.execPath, 'spikes/run-all.ts', '--quick', '--out', out], {
        cwd: REPO_ROOT,
        stdout: 'ignore',
        stderr: 'pipe',
      });
      const errors = await new Response(child.stderr).text();
      expect(await child.exited, errors).toBe(0);
      const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8')) as {
        simulations: {
          full: {workload: {erodedOverSettled: number; last: {land: number}}};
          repeats: {sameSnapshotHash: boolean};
        }[];
        refinements: {kind: string; alone: {workload: {pieces: number; outletShareOfRain: number}}}[];
      };
      const [simulation] = summary.simulations;
      expect(simulation!.repeats.sameSnapshotHash).toBe(true);
      expect(simulation!.full.workload.last.land).toBeGreaterThan(0);
      expect(simulation!.full.workload.erodedOverSettled).toBeCloseTo(1, 9);
      expect(summary.refinements.map(refinement => refinement.kind)).toEqual(['domain', 'sub-basin']);
      for (const {alone} of summary.refinements) {
        // One drainage tree, and all the rain that falls on it leaves through its outlet.
        expect(alone.workload.pieces).toBe(1);
        expect(alone.workload.outletShareOfRain).toBeCloseTo(1, 9);
      }
    } finally {
      rmSync(out, {recursive: true, force: true});
    }
  }, 60_000);
});
