// The sprint board: that it reads the real plan, that every complete sprint says what proves it,
// and that nothing but a result can make an item pass.
import {describe, expect, test} from 'bun:test';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {DEV_PARAMETERS, DEV_SEED} from '@planet/core';
import {generatePlaceholderProduct} from '@planet/service';
import {buildBoard, type HostReport, type Result} from '../../src/viewer/checks/board.ts';
import {PAGE_CHECKS} from '../../src/viewer/checks/browser.ts';
import {EVIDENCE} from '../../src/viewer/checks/evidence.ts';
import {acceptanceItems, parsePlan, readySprints} from '../../src/viewer/checks/plan.ts';
import {globeGeometry} from '../../src/viewer/src/globe.ts';
import {readJunit, testGroups} from '../../tools/checks/host.ts';

const ROOT = resolve(import.meta.dir, '../..');
const FILES = Object.fromEntries(
  readdirSync(join(ROOT, 'sprints')).map(name => [name, readFileSync(join(ROOT, 'sprints', name), 'utf8')]),
);
const PLAN = parsePlan(FILES['README.md']!, FILES);
const PASS: Result = {state: 'pass', detail: ''};
const GATES = ['typecheck', 'lint', 'numbers', 'build', 'test'];

const pagePasses = (): Record<string, Result> => Object.fromEntries(PAGE_CHECKS.map(check => [check.id, PASS]));
const hostPasses = (): HostReport => ({
  state: 'done',
  stale: false,
  commit: 'abc',
  runtime: 'bun',
  rows: {},
  gates: Object.fromEntries(GATES.map(name => [name, PASS])),
  tests: Object.fromEntries(testGroups(ROOT).flat().map(file => [file, PASS])),
});

describe('the plan', () => {
  test('the index and the sprint files agree, and every sprint has acceptance items', () => {
    expect(PLAN.problems).toEqual([]);
    expect(PLAN.sprints).toHaveLength(Object.keys(FILES).length - 1);
    expect(PLAN.milestones.flatMap(milestone => milestone.sprints)).toHaveLength(PLAN.sprints.length);
  });

  test('a disagreement is reported', () => {
    const changed = {...FILES, '04-partition-and-ids.md': FILES['04-partition-and-ids.md']!.replace(/\*\*Status:\*\* [^·\n]+/, '**Status:** in progress')};
    expect(parsePlan(FILES['README.md']!, changed).problems).toEqual([
      'sprint 04: status is "not started" in the index, "in progress" in its file',
    ]);
    const {['04-partition-and-ids.md']: _removed, ...missing} = FILES;
    expect(parsePlan(FILES['README.md']!, missing).problems).toContain('sprint 04: 04-partition-and-ids.md is missing');
  });

  test('bullets and an exit paragraph both give items', () => {
    expect(acceptanceItems('## Acceptance\n\n- One `a`\n  goes on *(BUILD_PLAN 1)*.\n- Two.\n\n## Numbers\n- no\n')).toEqual(['One a goes on.', 'Two.']);
    expect(acceptanceItems('## Acceptance\n\nAll pass: a; b c *(BUILD_PLAN 9)*.\n\nNot: this; that.\n')).toEqual(['a', 'b c']);
  });

  test('a sprint is ready only when everything it depends on is complete', () => {
    for (const sprint of readySprints(PLAN)) {
      for (const id of sprint.dependsOn) expect(PLAN.sprints.find(other => other.id === id)?.state).toBe('complete');
    }
  });
});

describe('the evidence', () => {
  test('every entry names exactly one acceptance item, and only checks that exist', () => {
    const ids = new Set(PAGE_CHECKS.map(check => check.id));
    expect(ids.size).toBe(PAGE_CHECKS.length);
    for (const [id, entries] of Object.entries(EVIDENCE)) {
      const items = PLAN.sprints.find(sprint => sprint.id === id)?.items ?? [];
      for (const entry of entries) {
        expect({entry: entry.item, matches: items.filter(item => item.startsWith(entry.item)).length}).toEqual({entry: entry.item, matches: 1});
        for (const check of entry.page ?? []) expect(ids).toContain(check);
        for (const gate of entry.gates ?? []) expect(GATES).toContain(gate);
        for (const file of entry.tests ?? []) expect(existsSync(join(ROOT, file))).toBe(true);
      }
    }
  });

  test('every page check is used, and every item of a complete sprint has an entry', () => {
    const used = new Set(Object.values(EVIDENCE).flatMap(entries => entries.flatMap(entry => entry.page ?? [])));
    expect(PAGE_CHECKS.map(check => check.id).filter(id => !used.has(id))).toEqual([]);
    for (const sprint of PLAN.sprints.filter(candidate => candidate.state === 'complete')) {
      const entries = EVIDENCE[sprint.id] ?? [];
      expect(sprint.items.filter(item => !entries.some(entry => item.startsWith(entry.item)))).toEqual([]);
    }
  });
});

describe('the board', () => {
  const verdictOf = (page: Record<string, Result>, host: HostReport | null, id: string) =>
    buildBoard(PLAN, {page, host})
      .flatMap(milestone => milestone.sprints)
      .find(view => view.sprint.id === id)!.verdict;

  test('a recorded status alone never passes', () => {
    expect(PLAN.sprints.find(sprint => sprint.id === '03')?.state).toBe('complete');
    expect(verdictOf({}, null, '03')).toBe('untested');
    expect(verdictOf(pagePasses(), null, '03')).toBe('untested');
  });

  test('a sprint passes when all its evidence does, and one failure fails its milestone', () => {
    expect(verdictOf(pagePasses(), hostPasses(), '03')).toBe('pass');
    const page: Record<string, Result> = {...pagePasses(), 'dig-keys': {state: 'fail', detail: 'broken'}};
    expect(verdictOf(page, hostPasses(), '03')).toBe('fail');
    expect(verdictOf(page, hostPasses(), '02')).toBe('pass');
    expect(buildBoard(PLAN, {page, host: hostPasses()})[0]!.verdict).toBe('fail');
  });
});

describe('the host runner', () => {
  test('the groups cover every test file once', () => {
    const files = testGroups(ROOT).flat();
    expect(new Set(files).size).toBe(files.length);
    expect(files).toContain('tests/viewer/checks.test.ts');
    expect(files).toContain('tests/service/edits.test.ts');
  });

  test('a report gives one result per file, and a file that ran nothing does not pass', () => {
    const suite = (name: string, tests: number, failures: number, skipped: number): string =>
      `  <testsuite name="${name}" file="${name}" tests="${tests}" failures="${failures}" skipped="${skipped}" time="1">\n    <testsuite name="inner" tests="1" failures="0" skipped="0">\n    </testsuite>\n  </testsuite>\n`;
    const results = readJunit(`<testsuites>\n${suite('a', 3, 0, 1)}${suite('b', 3, 1, 0)}${suite('c', 2, 0, 2)}</testsuites>`);
    expect(Object.keys(results)).toEqual(['a', 'b', 'c']);
    expect([results['a']!.state, results['b']!.state, results['c']!.state]).toEqual(['pass', 'fail', 'fail']);
  });
});

test('a patch lies on the front of the globe, clear of it even where it is dug, and faces outwards', () => {
  const product = generatePlaceholderProduct({
    ref: {type: 'patch', id: {face: 0, level: 0, x: 0, y: 0}, channels: ['height', 'material']},
    seed: new TextEncoder().encode(DEV_SEED),
    generatorVersion: '0.1.0',
    parameters: {...DEV_PARAMETERS, patchQuads: 8},
    edits: {digs: [{kind: 'dig', brick: {level: 0, i: 1, j: 1, k: 0}, reach: 1}], fluids: []},
  });
  if (product.type !== 'patch') throw new Error('expected a patch');
  const {positions, indices} = globeGeometry(product, 1);
  const point = (index: number): [number, number, number] => [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!];
  for (let index = 0; index < positions.length / 3; index++) {
    expect(Math.hypot(...point(index))).toBeGreaterThan(1);
    expect(point(index)[2]).toBeGreaterThan(0);
  }
  // The signed volume a triangle makes with the globe's centre is positive when it faces outwards.
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [point(indices[at]!), point(indices[at + 1]!), point(indices[at + 2]!)];
    const volume =
      a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    expect(volume).toBeGreaterThan(0);
  }
});
