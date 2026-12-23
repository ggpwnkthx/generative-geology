// `src/core/seed.ts` is the only module that may call `String.prototype.normalize`. Runtimes ship
// different Unicode versions, so a second call site could change an existing planet's bytes.
// The lint rule that enforces this arrives in sprint 02; this test holds the line until then.
import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const OWNER = 'src/core/seed.ts';
const SCANNED = ['src', 'tests', 'tools', '.github/scripts'];

type Call = {file: string; line: number};

export function findNormalizeCalls(source: string, file: string): Call[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const calls: Call[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'normalize'
    ) {
      const {line} = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      calls.push({file, line: line + 1});
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return calls;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('seed normalization ownership', () => {
  test('only src/core/seed.ts calls .normalize()', () => {
    const calls = SCANNED.flatMap(dir => sourceFiles(join(REPO_ROOT, dir)))
      .flatMap(file => findNormalizeCalls(readFileSync(file, 'utf8'), relative(REPO_ROOT, file)))
      .filter(call => call.file !== OWNER);
    expect(calls.map(call => `${call.file}:${call.line}`)).toEqual([]);
  });

  test('the owner does call it, exactly once', () => {
    const calls = findNormalizeCalls(readFileSync(join(REPO_ROOT, OWNER), 'utf8'), OWNER);
    expect(calls.length).toBe(1);
  });

  test('the scanner finds a call in a fixture', () => {
    expect(findNormalizeCalls(`const s = text.normalize('NFC');\n`, 'fixture.ts')).toEqual([{file: 'fixture.ts', line: 1}]);
  });
});
