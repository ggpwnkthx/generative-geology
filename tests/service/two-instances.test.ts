// Two service processes that share no data give identical hashes for the same world and edits.
//
// Here both run on this machine, so on one architecture. The milestone asks for one on x64 and one
// on ARM64: the CI job `two-instances` exports a report on a runner of each, with the same code, and
// `two-instances (compare)` holds them against each other.
import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareArchitectures, differences, instanceReport, type InstanceReport} from './instance.ts';

const [one, other] = await Promise.all([instanceReport(), instanceReport()]);

test('two instances agree on every product, natural and dug, and each made its own', () => {
  expect(differences(one, other)).toEqual([]);
  expect([one.notGenerated, other.notGenerated]).toEqual([[], []]);
  const names = Object.keys(one.products);
  // Every type of product, and after the digging the patches it opened and the bricks it changed.
  for (const start of ['patch:', 'brick:', 'features:']) expect(names.some(name => name.startsWith(start) && !name.includes(' at '))).toBe(true);
  for (const start of ['patch:', 'brick:']) expect(names.some(name => name.startsWith(start) && name.includes(' at '))).toBe(true);
  expect(names.length).toBeGreaterThan(100);
});

describe('the comparison', () => {
  const folder = mkdtempSync(join(tmpdir(), 'two-instances-'));
  afterAll(() => rmSync(folder, {recursive: true, force: true}));
  const file = (report: InstanceReport, name = report.arch): string => {
    mkdirSync(join(folder, `two-instances-${name}`), {recursive: true});
    const path = join(folder, `two-instances-${name}`, 'instance.json');
    writeFileSync(path, JSON.stringify(report));
    return path;
  };
  const [x64, arm64] = [{...one, arch: 'x64'}, {...other, arch: 'arm64'}];
  const [name] = Object.keys(one.products) as [string];

  test('passes a report of each architecture that agree', () => {
    expect(compareArchitectures([file(x64), file(arm64)])).toEqual([]);
  });

  test('fails on a hash that differs, a product one lacks, and one that was not made there', () => {
    const {[name]: _absent, ...fewer} = one.products;
    for (const [report, problem] of [
      [{...arm64, products: {...one.products, [name]: '0'.repeat(64)}}, `${name} differs`],
      [{...arm64, products: fewer}, 'and absent'],
      [{...arm64, notGenerated: [name]}, 'was not generated'],
      [{...arm64, planetId: '0'.repeat(64)}, 'the planetId differs'],
    ] as const) {
      const problems = compareArchitectures([file(x64), file(report)]);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(problem);
    }
  });

  test('is not made by two reports of one architecture, one report alone, or a mislabelled one', () => {
    expect(compareArchitectures([file(x64), file(x64)])).toEqual(['no report from arm64 — the comparison is incomplete']);
    expect(compareArchitectures([file(arm64)])).toEqual(['no report from x64 — the comparison is incomplete']);
    expect(compareArchitectures([file(x64), file(x64, 'arm64')]).join()).toContain('does not match the artifact name');
  });
});
