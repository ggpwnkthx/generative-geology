// The slice's products hash the same on every runtime: patches on both sides of each cut-off, feature
// sets, bricks, bricks and patches after digging, and the level the water comes to rest at.
//
// Here that means Bun and Node on this machine. CI compares the same hashes, as the `slice-` rows of
// the harness, across x64, ARM64 and the browsers, and the last tests are about that comparison.
import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {DEV_PARAMETERS, patchIdFromString} from '@planet/core';
import {ROW_NAMES} from './rows.ts';
import {runHarness} from './run.ts';
import {SLICE_ROWS, type SliceHash} from './slice.ts';

const [bun, node] = await Promise.all([process.execPath, 'node'].map(engine => runHarness<SliceHash[]>(engine, '--slice')));
const inRow = (row: string): SliceHash[] => bun!.filter(entry => entry.row === row);

describe('the slice’s products', () => {
  test('have the same hashes under Bun and Node, one by one', () => {
    if (node === null || node === undefined) {
      console.warn('node is not on PATH; only the Bun leg ran. CI runs both on both architectures.');
      return;
    }
    expect(node).toEqual(bun!);
  });

  test('are of every kind, with patches on both sides of each cut-off', () => {
    const {domainCutOffLevel, subBasinCutOffLevel, finestPatchLevel} = DEV_PARAMETERS;
    const levels = inRow('slice-patches').map(({name}) => patchIdFromString(name).level);
    for (const cutOff of [domainCutOffLevel, subBasinCutOffLevel]) {
      expect(levels).toContain(cutOff - 1);
      expect(levels).toContain(cutOff);
    }
    expect(levels).toContain(finestPatchLevel);
    expect(new Set(bun!.map(({row}) => row))).toEqual(new Set(SLICE_ROWS));
    for (const {hash} of bun!) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('show the digging: other bricks, opened patches, and one fluid body', () => {
    const before = new Map(inRow('slice-bricks').map(({name, hash}) => [name, hash]));
    const dug = inRow('slice-dug');
    const changed = dug.filter(({name, hash}) => before.has(name) && before.get(name) !== hash);
    // The shaft and the water in it, and the cavity it opens. The mouth of the cave stays as it was.
    expect(changed.length).toBe(2);
    expect(dug.length).toBeGreaterThan(before.size);
    expect(inRow('slice-water').map(({name}) => name)).toEqual(['1 fluid body']);
  });
});

describe('the comparison in CI', () => {
  const folder = mkdtempSync(join(tmpdir(), 'compare-'));
  afterAll(() => rmSync(folder, {recursive: true, force: true}));
  const rows = Object.fromEntries(ROW_NAMES.map(row => [row, 'a'.repeat(64)]));

  /** Runs compare.ts over the reports of the four Bun and Node legs. */
  function compare(armBun: Record<string, string>): {code: number; output: string} {
    const files = ['x64-node', 'x64-bun', 'arm64-node', 'arm64-bun'].map(leg => {
      const [arch, rt] = leg.split('-') as [string, string];
      const directory = join(folder, `cross-runtime-${leg}`);
      mkdirSync(directory, {recursive: true});
      const file = join(directory, 'cross-runtime.json');
      writeFileSync(file, JSON.stringify({rt, arch, rows: leg === 'arm64-bun' ? armBun : rows}));
      return file;
    });
    const {exitCode, stdout, stderr} = Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'compare.ts'), ...files]);
    return {code: exitCode ?? -1, output: `${stdout}${stderr}`};
  }

  test('covers every row there is, and a slice row that differs on one leg fails it', () => {
    expect(compare(rows)).toMatchObject({code: 0});
    for (const row of SLICE_ROWS) {
      const {code, output} = compare({...rows, [row]: 'b'.repeat(64)});
      expect(code).toBe(1);
      expect(output).toContain(`"${row}" differs across runtimes`);
    }
    const {[SLICE_ROWS[0]]: _missing, ...fewer} = rows;
    expect(compare(fewer).output).toContain(`missing required row "${SLICE_ROWS[0]}"`);
  });
});
