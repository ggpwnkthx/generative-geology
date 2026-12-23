// The core imports nothing from Bun, the browser or the network. This test enforces that on the
// syntax tree rather than by convention: it parses every file under src/core and fails on any
// module specifier that is not relative and on any name that belongs to a platform.
import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import ts from 'typescript';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const CORE_DIR = join(REPO_ROOT, 'src/core');

/**
 * Platform globals the core must not name. Each is here for a reason: a clock or a timer makes
 * output depend on when it ran, an environment or storage global makes it depend on the host, and
 * the encoding and crypto globals would tie the core's bytes to a platform implementation.
 */
const FORBIDDEN_NAMES = new Set([
  'Bun',
  'process',
  'Buffer',
  'globalThis',
  'window',
  'document',
  'navigator',
  'location',
  'self',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Worker',
  'SharedWorker',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'Date',
  'performance',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'queueMicrotask',
  'TextEncoder',
  'TextDecoder',
  'crypto',
  'URL',
  'URLSearchParams',
]);

type Finding = {file: string; line: number; what: string};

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
    ts.isSetAccessorDeclaration(parent)
  ) {
    return parent.name === node;
  }
  if (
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
  if (ts.isLabeledStatement(parent) || ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) {
    return parent.label === node;
  }
  return false;
}

/**
 * Names bound anywhere in the file. A reference to one of these is a local, not a platform global.
 * This is lexical, not a scope analysis: a file that deliberately imports a platform name from a
 * relative module would hide it, and the package's own `types: []` typecheck is what catches that.
 */
function declaredNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const add = (name: ts.Node | undefined): void => {
    if (name !== undefined && ts.isIdentifier(name)) names.add(name.text);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isParameter(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isImportSpecifier(node) ||
      ts.isImportClause(node)
    ) {
      add(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

export function findPlatformUse(source: string, file: string): Finding[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const findings: Finding[] = [];
  const declared = declaredNames(sourceFile);
  const at = (node: ts.Node, what: string): void => {
    const {line} = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    findings.push({file, line: line + 1, what});
  };
  const checkSpecifier = (node: ts.Node, specifier: string): void => {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      at(node, `imports "${specifier}"`);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (specifier !== undefined && ts.isStringLiteralLike(specifier)) checkSpecifier(specifier, specifier.text);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const [argument] = node.arguments;
      if ((isImport || isRequire) && argument !== undefined && ts.isStringLiteralLike(argument)) {
        checkSpecifier(argument, argument.text);
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isMetaProperty(node.expression) &&
      node.name.text === 'env'
    ) {
      at(node, 'reads import.meta.env');
    } else if (
      ts.isIdentifier(node) &&
      FORBIDDEN_NAMES.has(node.text) &&
      !declared.has(node.text) &&
      !isNamePosition(node)
    ) {
      at(node, `names ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  source.split('\n').forEach((line, index) => {
    if (/^\s*\/\/\/\s*<reference\s+types=/.test(line)) {
      findings.push({file, line: index + 1, what: 'references ambient types'});
    }
  });
  return findings;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('core platform independence', () => {
  test('no file under src/core imports or names a platform API', () => {
    const files = sourceFiles(CORE_DIR);
    expect(files.length).toBeGreaterThan(0);
    const findings = files.flatMap(file => findPlatformUse(readFileSync(file, 'utf8'), relative(REPO_ROOT, file)));
    expect(findings.map(f => `${f.file}:${f.line}: ${f.what}`)).toEqual([]);
  });

  test('the core package declares no dependencies', () => {
    const manifest = JSON.parse(readFileSync(join(CORE_DIR, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(manifest['dependencies']).toBeUndefined();
    expect(manifest['devDependencies']).toBeUndefined();
    expect(manifest['peerDependencies']).toBeUndefined();
  });

  // Without these the test above could pass with a scanner that never fires.
  test.each([
    ['a node import', `import {createHash} from 'node:crypto';\n`],
    ['a bare import', `import * as THREE from 'three';\n`],
    ['a type-only node import', `import type {Worker} from 'node:worker_threads';\n`],
    ['a re-export', `export {x} from 'bun';\n`],
    ['a dynamic import', `const fs = await import('node:fs');\n`],
    ['a require call', `const fs = require('fs');\n`],
    ['Bun', `Bun.serve({});\n`],
    ['process', `const port = process.env.PORT;\n`],
    ['globalThis', `const p = globalThis.process;\n`],
    ['window', `window.location.href;\n`],
    ['document', `document.getElementById('app');\n`],
    ['navigator', `navigator.hardwareConcurrency;\n`],
    ['fetch', `await fetch('/health');\n`],
    ['Date', `const now = Date.now();\n`],
    ['performance', `performance.now();\n`],
    ['setTimeout', `setTimeout(() => {}, 1);\n`],
    ['TextEncoder', `new TextEncoder().encode('x');\n`],
    ['crypto', `crypto.subtle.digest('SHA-256', new Uint8Array());\n`],
    ['import.meta.env', `const mode = import.meta.env.MODE;\n`],
    ['an ambient types reference', `/// <reference types="bun" />\nexport {};\n`],
  ])('the scanner rejects %s', (_label, source) => {
    expect(findPlatformUse(source, 'fixture.ts').map(f => f.what)).not.toEqual([]);
  });

  test.each([
    ['relative imports', `import {normalizeSeed} from './seed.ts';\nexport {DEV_SEED} from './seed.ts';\n`],
    ['arithmetic', `const x = Math.sqrt(a * a + b * b) % 7;\n`],
    ['a property named like a platform global', `const o = {process: 1, window: 2};\nreturn o.process + shape.window;\n`],
    ['a parameter named like a platform global', `export function f(Date: number): number {\n  return Date + 1;\n}\n`],
    ['a comment mentioning fetch', `// fetch is forbidden here, and so is Date\nconst x = 1;\n`],
  ])('the scanner accepts %s', (_label, source) => {
    expect(findPlatformUse(source, 'fixture.ts')).toEqual([]);
  });
});
