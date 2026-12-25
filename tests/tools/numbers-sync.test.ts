import {afterEach, describe, expect, test} from 'bun:test';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {
  checkSprintClaims,
  isPending,
  readNumbers,
  readSprintClaims,
  sprintIds,
  syncNumbers,
} from '../../tools/numbers/sync.ts';

const REPO_ROOT = resolve(import.meta.dir, '../..');

const fixtures: string[] = [];

/** A throwaway copy of the planning documents, so a test can break one without touching the repo. */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'numbers-sync-'));
  fixtures.push(dir);
  cpSync(join(REPO_ROOT, 'docs'), join(dir, 'docs'), {recursive: true});
  cpSync(join(REPO_ROOT, 'sprints'), join(dir, 'sprints'), {recursive: true});
  cpSync(join(REPO_ROOT, 'BUILD_PLAN.md'), join(dir, 'BUILD_PLAN.md'));
  return dir;
}

function edit(dir: string, file: string, from: string, to: string): void {
  const path = join(dir, file);
  const content = readFileSync(path, 'utf8');
  if (!content.includes(from)) throw new Error(`${file} does not contain ${JSON.stringify(from)}`);
  writeFileSync(path, content.replace(from, to));
}

/**
 * Expects exactly these problems, in this order. Each problem must contain its fragment; the line
 * number inside the message is not asserted, so editing a sprint file does not break the test.
 */
function expectProblems(problems: string[], ...fragments: string[]): void {
  const withoutLineNumbers = problems.map(problem => problem.replace(/^(\S+?):\d+: /, '$1: '));
  expect(withoutLineNumbers.length).toBe(fragments.length);
  fragments.forEach((fragment, index) => {
    expect(withoutLineNumbers[index]).toContain(fragment);
  });
}

afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, {recursive: true, force: true});
});

describe('numbers sync on the repository', () => {
  test('the package as committed passes: four tables in step, every claim matched', () => {
    expect(syncNumbers(REPO_ROOT, false)).toEqual({problems: [], changed: []});
  });

  test('every sprint file has a Numbers section', () => {
    const sprints = readSprintClaims(REPO_ROOT);
    expect(sprints.length).toBe(26);
    expect(sprints.filter(doc => !doc.hasNumbersSection)).toEqual([]);
  });

  test('the two unsettled rows are marked pending and are exempt from claims', () => {
    const pending = readNumbers(REPO_ROOT).rows.filter(isPending).map(row => row.quantity);
    expect(pending).toEqual(['Mass-balance tolerance', 'Plausibility targets']);
    // Sprint 14 claims both; sprint 13, named as the owner of one, claims neither. Neither is a problem.
    expect(checkSprintClaims(readNumbers(REPO_ROOT), readSprintClaims(REPO_ROOT))).toEqual([]);
  });

  test('only two-digit tokens name sprints', () => {
    expect(sprintIds('—')).toEqual([]);
    expect(sprintIds('22, and a real distant region in 26')).toEqual(['22', '26']);
    expect(sprintIds('05 (inner loops), 07 (slice), 16 (job)')).toEqual(['05', '07', '16']);
    expect(sprintIds('125 steps of 2 million years at 1.1 km')).toEqual([]);
  });
});

describe('numbers sync detects', () => {
  test('a stale generated table, and --write repairs it', () => {
    const dir = fixture();
    edit(dir, 'docs/numbers.md', '| Planet radius | 6,371 km |', '| Planet radius | 6,370 km |');

    const stale = syncNumbers(dir, false);
    expect(stale.changed).toEqual([]);
    expect(stale.problems).toEqual([
      'BUILD_PLAN.md: the numbers table is stale — run "bun run numbers:sync"',
      'sprints/README.md: the numbers table is stale — run "bun run numbers:sync"',
    ]);

    const written = syncNumbers(dir, true);
    expect(written).toEqual({problems: [], changed: ['BUILD_PLAN.md', 'sprints/README.md']});
    expect(readFileSync(join(dir, 'BUILD_PLAN.md'), 'utf8')).toContain('| Planet radius | 6,370 km | — | 07 |');
    expect(syncNumbers(dir, false)).toEqual({problems: [], changed: []});
  });

  test('a stale derived-constraints table', () => {
    const dir = fixture();
    edit(dir, 'docs/numbers.md', '| 12 |\n| The 500 ms distant-edit', '| 11 |\n| The 500 ms distant-edit');
    expect(syncNumbers(dir, false).problems).toEqual([
      'BUILD_PLAN.md: the derived table is stale — run "bun run numbers:sync"',
      'sprints/README.md: the derived table is stale — run "bun run numbers:sync"',
    ]);
  });

  test('a sprint that claims a row it does not own', () => {
    const dir = fixture();
    edit(dir, 'sprints/03-protocol-encoding-instrumentation.md', '## Numbers\n', '## Numbers\n\n- Confirms: `Planet radius`.\n');
    expectProblems(
      syncNumbers(dir, false).problems,
      'sprints/03-protocol-encoding-instrumentation.md: sprint 03 claims "Planet radius", but the row names only 07',
    );
  });

  test('a row that names a sprint which does not claim it', () => {
    const dir = fixture();
    edit(dir, 'docs/numbers.md', '| Planet radius | 6,371 km | — | 07 |', '| Planet radius | 6,371 km | — | 08 |');
    expect(syncNumbers(dir, false).problems).toContain(
      'docs/numbers.md: row "Planet radius" names sprint 08 in "Confirmed in", but sprints/08-hosted-service-and-identity.md does not claim it',
    );
  });

  test('a claim that was deleted from a sprint', () => {
    const dir = fixture();
    edit(dir, 'sprints/02-deterministic-math-kernel.md', '- Confirms: `Runtimes tested`.', '- None confirmed here.');
    expectProblems(
      syncNumbers(dir, false).problems,
      'row "Runtimes tested" names sprint 02 in "Confirmed in", but sprints/02-deterministic-math-kernel.md does not claim it',
    );
  });

  test('a row that names a sprint with no file', () => {
    const dir = fixture();
    edit(dir, 'docs/numbers.md', '| Planet radius | 6,371 km | — | 07 |', '| Planet radius | 6,371 km | — | 31 |');
    expect(syncNumbers(dir, false).problems).toContain(
      'docs/numbers.md: row "Planet radius" names sprint 31 in "Confirmed in", but there is no sprints/31-*.md',
    );
  });

  test('a claim on a row that does not exist', () => {
    const dir = fixture();
    edit(dir, 'sprints/01-tooling-and-skeletons.md', '## Numbers\n', '## Numbers\n\n- Estimates: `Sea level`.\n');
    expectProblems(
      syncNumbers(dir, false).problems,
      'sprints/01-tooling-and-skeletons.md: claims "Sea level", which is not a row of docs/numbers.md',
    );
  });

  test('a claim line that names no row', () => {
    const dir = fixture();
    edit(dir, 'sprints/01-tooling-and-skeletons.md', '- Estimates: `Runtimes tested`.', '- Estimates: the runtime list.');
    expectProblems(
      syncNumbers(dir, false).problems,
      'sprints/01-tooling-and-skeletons.md: a claim line names no row',
      'row "Runtimes tested" names sprint 01 in "Estimated in", but sprints/01-tooling-and-skeletons.md does not claim it',
    );
  });

  test('a sprint file without a Numbers section', () => {
    const dir = fixture();
    edit(dir, 'sprints/04-partition-and-ids.md', '## Numbers\n', '## Not numbers\n');
    expectProblems(syncNumbers(dir, false).problems, 'sprints/04-partition-and-ids.md: no "## Numbers" section');
  });

  test('a duplicate quantity', () => {
    const dir = fixture();
    const [row = ''] = /^\| Planet radius \|.*$/m.exec(readFileSync(join(dir, 'docs/numbers.md'), 'utf8')) ?? [];
    expect(row).not.toBe('');
    edit(dir, 'docs/numbers.md', row, `${row}\n${row}`);
    expect(syncNumbers(dir, false).problems).toContain('docs/numbers.md: quantity "Planet radius" appears more than once');
  });

  test('a broken marker, which --write leaves alone', () => {
    const dir = fixture();
    edit(dir, 'sprints/README.md', '<!-- numbers-table:end -->', '<!-- numbers-table:stop -->');
    const before = readFileSync(join(dir, 'sprints/README.md'), 'utf8');
    const result = syncNumbers(dir, true);
    expect(result.changed).toEqual([]);
    expect(result.problems).toEqual([
      'sprints/README.md: expected exactly one "<!-- numbers-table:begin … <!-- numbers-table:end -->" region',
    ]);
    expect(readFileSync(join(dir, 'sprints/README.md'), 'utf8')).toBe(before);
  });

  test('several rows on one claim line, and a re-check claim', () => {
    const dir = fixture();
    edit(dir, 'sprints/15-lazy-regional-history.md', '- Re-checks: `Formation cell`.', '- Re-checks: `Formation cell` and `Planet radius`.');
    // Sprint 15 is named only in "re-checked in 15" on the Formation cell row, so Planet radius
    // is a row it does not own.
    expectProblems(
      syncNumbers(dir, false).problems,
      'sprints/15-lazy-regional-history.md: sprint 15 claims "Planet radius", but the row names only 07',
    );
  });
});

describe('numbers sync accepts', () => {
  test('prose in a Numbers section that is not a claim line', () => {
    const dir = fixture();
    edit(
      dir,
      'sprints/01-tooling-and-skeletons.md',
      '- Reference hardware is recorded here;',
      '- `Planet radius` and `History` are settled later;',
    );
    expect(syncNumbers(dir, false)).toEqual({problems: [], changed: []});
  });
});
