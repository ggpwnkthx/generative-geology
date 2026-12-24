// The core imports nothing from Bun, the browser or the network. This test enforces that on the
// syntax tree rather than by convention: it parses every file under src/core and fails on any
// module specifier that leads out of src/core, whether by a package name or by a relative path, and
// on the platform names people reach for. Typecheck knows all the others, so this test also holds
// the core to being type-checked without any platform's types.
import {describe, expect, test} from 'bun:test';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import {dirname, join, relative, resolve, sep} from 'node:path';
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

/** A source to scan, and the file it stands in for when that matters. */
type Fixture = [label: string, source: string, file?: string];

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
 * What a file only `declare`s is bound elsewhere, and that is how a platform global gets past
 * typecheck, so it does not count.
 */
function declaredNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const add = (name: ts.Node | undefined): void => {
    if (name !== undefined && ts.isIdentifier(name)) names.add(name.text);
  };
  const isAmbient = (node: ts.Node): boolean =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some(modifier => modifier.kind === ts.SyntaxKind.DeclareKeyword);
  const visit = (node: ts.Node): void => {
    if (isAmbient(node)) return;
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

/** True when a relative specifier, written in this file, leads to something inside src/core. */
function staysInCore(file: string, specifier: string): boolean {
  const target = resolve(REPO_ROOT, dirname(file), specifier);
  return relative(CORE_DIR, target).split(sep)[0] !== '..';
}

/** Everything a source file does that ties it to a platform. The file is named from the repository root. */
export function findPlatformUse(source: string, file: string): Finding[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const findings: Finding[] = [];
  const declared = declaredNames(sourceFile);
  const atPosition = (position: number, what: string): void => {
    findings.push({file, line: sourceFile.getLineAndCharacterOfPosition(position).line + 1, what});
  };
  const at = (node: ts.Node, what: string): void => atPosition(node.getStart(sourceFile), what);
  const checkSpecifier = (node: ts.Node, specifier: string): void => {
    const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
    // A relative path is not enough: the service, and all it imports, is one `../` away.
    if (!isRelative || !staysInCore(file, specifier)) at(node, `imports "${specifier}"`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      if (specifier !== undefined && ts.isStringLiteralLike(specifier)) checkSpecifier(specifier, specifier.text);
    } else if (ts.isExternalModuleReference(node)) {
      if (ts.isStringLiteralLike(node.expression)) checkSpecifier(node, node.expression.text);
    } else if (ts.isImportTypeNode(node)) {
      const {argument} = node;
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteralLike(argument.literal)) {
        checkSpecifier(argument, argument.literal.text);
      }
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      // `import(…)`, and `import.defer(…)` and the like, which are the same call with a phase.
      const isImport =
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isMetaProperty(callee) && callee.keywordToken === ts.SyntaxKind.ImportKeyword);
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      const [argument] = node.arguments;
      if (isImport || isRequire) {
        // A specifier worked out at run time could name anything, so there is nothing to check.
        if (argument !== undefined && ts.isStringLiteralLike(argument)) checkSpecifier(argument, argument.text);
        else at(node, 'imports a computed specifier');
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

  for (const {fileName, pos} of sourceFile.referencedFiles) {
    if (!staysInCore(file, fileName)) atPosition(pos, `references "${fileName}"`);
  }
  for (const {fileName, pos} of [...sourceFile.typeReferenceDirectives, ...sourceFile.libReferenceDirectives]) {
    atPosition(pos, `references the ambient types of "${fileName}"`);
  }
  return findings;
}

/** Every source file under a folder. Links are followed: what they lead to is part of the core too. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.[cm]?[jt]sx?$/.test(name) ? [path] : [];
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
    // Of any kind: dependencies, devDependencies, peerDependencies, optionalDependencies and so on.
    expect(Object.keys(manifest).filter(field => /dependencies/i.test(field))).toEqual([]);
  });

  test('the core is type-checked without the types of any platform', () => {
    const {config} = ts.readConfigFile(join(CORE_DIR, 'tsconfig.json'), path => readFileSync(path, 'utf8')) as {
      config: {compilerOptions: Record<string, unknown>};
    };
    expect(config.compilerOptions).toMatchObject({lib: ['ES2023'], types: []});
  });

  // Without these the test above could pass with a scanner that never fires.
  test.each<Fixture>([
    ['a node import', `import {createHash} from 'node:crypto';\n`],
    ['a bare import', `import * as THREE from 'three';\n`],
    ['a type-only node import', `import type {Worker} from 'node:worker_threads';\n`],
    ['a re-export', `export {x} from 'bun';\n`],
    ['a dynamic import', `const fs = await import('node:fs');\n`],
    ['a require call', `const fs = require('fs');\n`],
    ['a relative import that leaves the core', `import {startService} from '../service/http/server.ts';\n`],
    ['a relative re-export that leaves the core', `export {startService} from '../service/http/server.ts';\n`],
    ['a relative dynamic import that leaves the core', `const service = await import('../service/index.ts');\n`],
    ['a relative type import that leaves the core', `import type {Service} from '../service/index.ts';\n`],
    ['an inline type import that leaves the core', `export type S = import('../service/index.ts').Service;\n`],
    ['a relative import that leaves the core through one of its folders', `import {x} from './math/../../client/index.ts';\n`],
    ['a relative import of a neighbour whose name starts like the core', `import {x} from '../core-tools/index.ts';\n`],
    ['a relative import that leaves the core from a nested folder', `import {x} from '../../client/index.ts';\n`, 'src/core/math/fixture.ts'],
    ['a deferred import that leaves the core', `const service = await import.defer('../service/index.ts');\n`],
    ['an import assignment that leaves the core', `import service = require('../service/index.ts');\n`],
    ['a computed import', `const module = await import(name);\n`],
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
    ['a platform global the file declares itself', `declare const crypto: {randomUUID(): string};\ncrypto.randomUUID();\n`],
    ['an ambient types reference', `/// <reference types="bun" />\nexport {};\n`],
    ['an ambient types reference with spaces in it', `/// <reference types = "bun" />\nexport {};\n`],
    ['a reference to the browser library', `/// <reference lib="dom" />\nexport {};\n`],
    ['a file reference that leaves the core', `/// <reference path="../service/index.ts" />\nexport {};\n`],
  ])('the scanner rejects %s', (_label, source, file = 'src/core/fixture.ts') => {
    expect(findPlatformUse(source, file).map(f => f.what)).not.toEqual([]);
  });

  test.each<Fixture>([
    ['relative imports', `import {normalizeSeed} from './seed.ts';\nexport {DEV_SEED} from './seed.ts';\n`],
    ['a relative import from a nested folder', `import {normalizeSeed} from '../seed.ts';\n`, 'src/core/math/fixture.ts'],
    ['arithmetic', `const x = Math.sqrt(a * a + b * b) % 7;\n`],
    ['a property named like a platform global', `const o = {process: 1, window: 2};\nreturn o.process + shape.window;\n`],
    ['a parameter named like a platform global', `export function f(Date: number): number {\n  return Date + 1;\n}\n`],
    ['a comment mentioning fetch', `// fetch is forbidden here, and so is Date\nconst x = 1;\n`],
  ])('the scanner accepts %s', (_label, source, file = 'src/core/fixture.ts') => {
    expect(findPlatformUse(source, file)).toEqual([]);
  });
});
