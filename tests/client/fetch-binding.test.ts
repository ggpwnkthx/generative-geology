// The platform fetch is only ever called, never captured.
//
// In a browser `fetch` belongs to the global object, and WebIDL checks the receiver: a copy stored
// in a variable or a field loses it, and the call throws "Failed to execute 'fetch' on 'Window':
// Illegal invocation" before anything is sent. Bun does not enforce the receiver, so no runtime
// test here can see the difference between calling the global and calling a copy of it — this one
// reads the source instead, which is the same approach tests/contracts/core-platform.test.ts takes
// for the core's platform names.
import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const CLIENT_DIR = join(REPO_ROOT, 'src/client');

/** True when the identifier is a declaration name or a property name rather than a reference. */
function isNamePosition(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isPropertyAssignment(parent)) return parent.name === node && !ts.isShorthandPropertyAssignment(parent);
  if (
    ts.isPropertySignature(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isParameter(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isBindingElement(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isClassDeclaration(parent) ||
    ts.isInterfaceDeclaration(parent) ||
    ts.isTypeAliasDeclaration(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === node;
  }
  return false;
}

/**
 * Every reference to `fetch` that is neither the callee of a call nor a type query.
 *
 * A call keeps the receiver the reference form gives it; a type query never runs. Anything else —
 * an assignment, an argument, a return — is a copy, and a copy is what breaks in a browser.
 */
export function findCapturedFetch(source: string, file: string): string[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const findings: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'fetch' && !isNamePosition(node)) {
      const parent = node.parent;
      const called = parent !== undefined && ts.isCallExpression(parent) && parent.expression === node;
      const typeQuery = parent !== undefined && ts.isTypeQueryNode(parent) && parent.exprName === node;
      if (!called && !typeQuery) {
        const {line} = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        findings.push(`${file}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return findings;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('the platform fetch', () => {
  test('is only ever called, never stored or passed on', () => {
    const files = sourceFiles(CLIENT_DIR);
    expect(files.length).toBeGreaterThan(0);
    const findings = files.flatMap(file => findCapturedFetch(readFileSync(file, 'utf8'), relative(REPO_ROOT, file)));
    expect(findings).toEqual([]);
  });

  // Without these the test above could pass with a scanner that never fires.
  test.each([
    ['accepts a call', `fetch(url, init);\n`, false],
    ['accepts a type query', `type Fetch = typeof fetch;\n`, false],
    ['accepts a property named fetch', `const options = {fetch: 1};\noptions.fetch;\n`, false],
    ['accepts a call through the global object', `globalThis.fetch(url);\n`, false],
    ['rejects a stored copy', `const request = fetch;\n`, true],
    ['rejects a copy in a field', `class C {\n  #request = fetch;\n}\n`, true],
    ['rejects a copy in a default', `function call(request = fetch) {\n  return request;\n}\n`, true],
    ['rejects a copy passed on', `run(fetch);\n`, true],
    ['rejects a copy returned', `function get() {\n  return fetch;\n}\n`, true],
    ['rejects a copy in a shorthand property', `const options = {fetch};\n`, true],
  ])('the scanner %s', (_label, source, fires) => {
    expect(findCapturedFetch(source, 'fixture.ts').length > 0).toBe(fires);
  });
});
