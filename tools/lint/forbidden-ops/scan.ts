// The forbidden-operation scanner.
//
// BUILD_PLAN.md's numeric policy is an allowlist of `Math` members plus a list of order and
// environment sources that generation code may not touch. This module is the single definition of
// that policy: the ESLint rule in index.ts reports what it finds, and the self-test in
// tests/numerics/lint-rule.test.ts checks that it still fires on every forbidden name.
//
// The policy is fail closed on purpose. Anything that is not on the allowlist is forbidden, so a
// member a later ECMAScript edition adds to `Math` is rejected until someone allows it
// deliberately and re-runs the cross-runtime harness. The named blacklist below exists to explain
// the mistakes people actually make, not to define the boundary.
//
// The scanner works on the TypeScript syntax tree rather than on ESLint's, so the self-test can
// call it directly on a fixture string without spinning up a linter.
import ts from 'typescript';

/** The `Math` functions generation code may call. */
export const ALLOWED_MATH_FUNCTIONS: readonly string[] = ['sqrt', 'floor', 'abs', 'imul', 'fround'];

/** The `Math` constants generation code may read; each is an exactly specified double. */
export const ALLOWED_MATH_CONSTANTS: readonly string[] = [
  'E',
  'LN2',
  'LN10',
  'LOG2E',
  'LOG10E',
  'PI',
  'SQRT1_2',
  'SQRT2',
];

/** Every `Math` member the allowlist permits. */
export const ALLOWED_MATH_MEMBERS: readonly string[] = [...ALLOWED_MATH_FUNCTIONS, ...ALLOWED_MATH_CONSTANTS];

/**
 * The `Math` members the plan names as forbidden, kept so the self-test can prove the rule still
 * fires on each one. The rule does not consult this list: it rejects everything outside the
 * allowlist, which is a superset of these names.
 */
export const EXPLICITLY_REJECTED_MATH_MEMBERS: readonly string[] = [
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'exp',
  'log',
  'pow',
  'cbrt',
  'hypot',
  'sinh',
  'cosh',
  'tanh',
  'random',
  'round',
  'trunc',
  'ceil',
  'sign',
  'min',
  'max',
  'clz32',
  'log2',
  'log10',
  'expm1',
  'log1p',
  'asinh',
  'acosh',
  'atanh',
  'f16round',
  'sumPrecise',
];

/** Names that make a result depend on the clock, the environment or the host. */
export const FORBIDDEN_ENVIRONMENT_NAMES: readonly string[] = [
  'Date',
  'performance',
  'process',
  'Bun',
  'Deno',
  'navigator',
  'os',
  'Intl',
  'globalThis',
];

/** The two spellings of the power operator. */
const POWER_OPERATORS: readonly ts.SyntaxKind[] = [
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskEqualsToken,
];

/** Property names that make a result depend on the host's locale or on text normalization. */
export const FORBIDDEN_PROPERTY_NAMES: readonly string[] = ['localeCompare', 'toLocaleString', 'normalize'];

/** The `Object` members whose result order is the engine's. */
export const ORDERED_OBJECT_MEMBERS: readonly string[] = ['keys', 'values', 'entries'];

/** The core sorters that turn an unordered collection into a total order. */
export const TOTAL_ORDER_SORTERS: readonly string[] = ['sortNumbers', 'sortByKeys'];

/** The one file allowed to normalize text. */
const SEED_OWNER = 'src/core/seed.ts';

export type FindingKind = 'math' | 'order' | 'environment';

export type Finding = {
  /** 1-based line. */
  readonly line: number;
  /** 0-based column, as ESLint reports it. */
  readonly column: number;
  readonly kind: FindingKind;
  readonly message: string;
};

/** True when this file is the single owner of text normalization. */
export function isSeedOwner(file: string): boolean {
  return file.replaceAll('\\', '/').endsWith(SEED_OWNER);
}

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
  if (ts.isLabeledStatement(parent) || ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) {
    return parent.label === node;
  }
  return false;
}

function isMapOrSetNew(node: ts.Node): boolean {
  return (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    (node.expression.text === 'Map' || node.expression.text === 'Set')
  );
}

/** True when the expression is a collection whose iteration order is insertion order. */
function isInsertionOrdered(expression: ts.Expression, bindings: Set<string>): boolean {
  if (ts.isIdentifier(expression)) return bindings.has(expression.text);
  if (isMapOrSetNew(expression)) return true;
  if (
    ts.isCallExpression(expression) &&
    ts.isPropertyAccessExpression(expression.expression) &&
    ['keys', 'values', 'entries'].includes(expression.expression.name.text)
  ) {
    return isInsertionOrdered(expression.expression.expression, bindings);
  }
  return false;
}

/** True when the call is a direct argument of one of the core total-order sorters. */
function isSortedByCore(node: ts.Expression): boolean {
  const parent = node.parent;
  return (
    parent !== undefined &&
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    TOTAL_ORDER_SORTERS.includes(parent.expression.text) &&
    parent.arguments.some(argument => argument === node)
  );
}

/**
 * Returns everything this source does that the numeric policy forbids.
 *
 * The scan is syntactic. It cannot see through a helper that returns a `Map`, and it does not try
 * to: a false positive in generation code costs a rewrite, while a missed insertion-order
 * iteration costs a planet that differs between two regions. The order-independence tests in
 * tests/determinism cover what a syntactic rule cannot.
 */
export function scanForbiddenOperations(source: string, file: string): Finding[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const findings: Finding[] = [];
  const report = (node: ts.Node, kind: FindingKind, message: string): void => {
    const {line, character} = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    findings.push({line: line + 1, column: character, kind, message});
  };

  // Identifiers bound to `new Map(...)` or `new Set(...)` in this file.
  const insertionOrderedBindings = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      if (isMapOrSetNew(node.initializer)) insertionOrderedBindings.add(node.name.text);
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);

  const visit = (node: ts.Node): void => {
    if (ts.isForInStatement(node)) {
      report(node, 'order', 'for…in enumerates in an engine-defined order; iterate a total order instead');
    } else if (ts.isBinaryExpression(node) && POWER_OPERATORS.includes(node.operatorToken.kind)) {
      const operator = node.operatorToken.getText(sourceFile);
      report(node, 'math', `the ${operator} operator is implementation-approximated; use pow from the kernel`);
    } else if (ts.isIdentifier(node) && !isNamePosition(node)) {
      const parent = node.parent;
      if (node.text === 'Math') {
        if (parent !== undefined && ts.isPropertyAccessExpression(parent) && parent.expression === node) {
          const member = parent.name.text;
          if (!ALLOWED_MATH_MEMBERS.includes(member)) {
            report(node, 'math', `Math.${member} is not on the numeric-policy allowlist`);
          }
        } else if (parent !== undefined && ts.isElementAccessExpression(parent) && parent.expression === node) {
          report(node, 'math', 'Math[...] hides the member from the allowlist; name the member');
        } else {
          report(node, 'math', 'Math may only be used as Math.<allowed member>');
        }
      } else if (FORBIDDEN_ENVIRONMENT_NAMES.includes(node.text)) {
        report(node, 'environment', `${node.text} makes a result depend on the host`);
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (FORBIDDEN_PROPERTY_NAMES.includes(name)) {
        if (name === 'normalize') {
          if (!isSeedOwner(file)) {
            report(node, 'order', 'only src/core/seed.ts may normalize text; runtimes ship different Unicode versions');
          }
        } else {
          report(node, 'order', `.${name}() depends on the host's locale data`);
        }
      } else if (ts.isMetaProperty(node.expression) && name === 'env') {
        report(node, 'environment', 'import.meta.env makes a result depend on the build');
      }
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const callee = node.expression;
      const owner = callee.expression;
      const name = callee.name.text;
      if (
        ts.isIdentifier(owner) &&
        owner.text === 'Object' &&
        ORDERED_OBJECT_MEMBERS.includes(name) &&
        !isSortedByCore(node)
      ) {
        report(node, 'order', `Object.${name}() yields the engine's order; sort by a total order before iterating`);
      } else if (name === 'sort' && node.arguments.length === 0) {
        report(node, 'order', 'sort() without a comparator orders by string conversion');
      } else if (name === 'forEach' && isInsertionOrdered(owner, insertionOrderedBindings)) {
        report(node, 'order', 'iterating a Map or Set yields insertion order, which a worker pool makes scheduling-dependent');
      }
    } else if (ts.isForOfStatement(node)) {
      if (isInsertionOrdered(node.expression, insertionOrderedBindings) && !isSortedByCore(node.expression)) {
        report(node, 'order', 'iterating a Map or Set yields insertion order, which a worker pool makes scheduling-dependent');
      }
    } else if (ts.isSpreadElement(node)) {
      if (isInsertionOrdered(node.expression, insertionOrderedBindings) && !isSortedByCore(node.expression)) {
        report(node, 'order', 'spreading a Map or Set yields insertion order');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return findings;
}
