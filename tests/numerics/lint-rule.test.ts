// The self-test of the forbidden-operation rule.
//
// A lint rule that quietly stops firing is worse than no rule, because the code that depends on
// it keeps passing. So every forbidden name gets its own fixture and its own test here: if the
// rule stops firing on any single one, that one test fails. The allowed equivalents are checked
// too, so a rule that fires on everything is caught as well.
//
// The last group proves the rule is actually wired into `bun run lint` for generation code, not
// merely correct in isolation.
import {describe, expect, test} from 'bun:test';
import {resolve} from 'node:path';
import {ESLint, Linter} from 'eslint';
import {parser as tsParser} from 'typescript-eslint';
import repoConfig from '../../eslint.config.js';
import forbiddenOps, {
  ALLOWED_MATH_CONSTANTS,
  ALLOWED_MATH_FUNCTIONS,
  ALLOWED_MATH_MEMBERS,
  EXPLICITLY_REJECTED_MATH_MEMBERS,
  FORBIDDEN_ENVIRONMENT_NAMES,
  FORBIDDEN_PROPERTY_NAMES,
  ORDERED_OBJECT_MEMBERS,
  scanForbiddenOperations,
  TOTAL_ORDER_SORTERS,
  type Finding,
} from '../../tools/lint/forbidden-ops/index.ts';

const FIXTURE_FILE = 'src/core/fixture.ts';
const SEED_FILE = 'src/core/seed.ts';

/**
 * The names the policy allows and forbids, written out again here.
 *
 * They repeat the rule's own lists on purpose. A fixture made from the rule's list goes away with
 * the name it was made from, so a name dropped by mistake would leave no test behind to fail.
 */
const POLICY = {
  allowedMathFunctions: ['sqrt', 'floor', 'abs', 'imul', 'fround'],
  allowedMathConstants: ['E', 'LN2', 'LN10', 'LOG2E', 'LOG10E', 'PI', 'SQRT1_2', 'SQRT2'],
  rejectedMathMembers: [
    // Forbidden by name.
    'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'pow', 'cbrt', 'hypot',
    'sinh', 'cosh', 'tanh', 'random',
    // Exact, but not on the allowed list.
    'round', 'trunc', 'ceil', 'sign', 'min', 'max', 'clz32',
    // The other members today's engines have.
    'log2', 'log10', 'expm1', 'log1p', 'asinh', 'acosh', 'atanh', 'f16round', 'sumPrecise',
  ],
  environmentNames: ['Date', 'performance', 'process', 'Bun', 'Deno', 'navigator', 'os', 'Intl', 'globalThis'],
  localeMethods: ['localeCompare', 'toLocaleString'],
  orderedObjectMembers: ['keys', 'values', 'entries'],
  // What makes an engine's order acceptable.
  sorters: ['sortNumbers', 'sortByKeys'],
} as const;

type Fixture = {name: string; source: string; file?: string};

/** One fixture per forbidden name or construct, each with the message it must produce. */
const FORBIDDEN: readonly (Fixture & {message: RegExp})[] = [
  ...POLICY.rejectedMathMembers.map(name => ({
    name: `Math.${name}`,
    source: `export const value = Math.${name}(x);\n`,
    message: new RegExp(`Math\\.${name} is not on the numeric-policy allowlist`),
  })),
  {name: 'the ** operator', source: `export const value = x ** 2;\n`, message: /\*\* operator/},
  {name: 'the **= operator', source: `let value = 2;\nvalue **= x;\n`, message: /\*\*= operator/},
  {name: 'Math element access', source: `export const value = Math['sin'](x);\n`, message: /Math\[\.\.\.\]/},
  {name: 'Math as a value', source: `export const m = Math;\n`, message: /Math may only be used/},
  {name: 'for…in', source: `for (const key in shape) use(key);\n`, message: /for…in/},
  ...POLICY.orderedObjectMembers.map(name => ({
    name: `Object.${name} without a sort`,
    source: `for (const item of Object.${name}(shape)) use(item);\n`,
    message: new RegExp(`Object\\.${name}`),
  })),
  {
    name: 'Object.keys handed to something that does not sort',
    source: `use(Object.keys(shape));\n`,
    message: /Object\.keys/,
  },
  {
    name: 'iterating a Map',
    source: `const m = new Map<string, number>();\nfor (const entry of m) use(entry);\n`,
    message: /insertion order/,
  },
  {
    name: 'iterating a Set',
    source: `const s = new Set<number>();\nfor (const value of s) use(value);\n`,
    message: /insertion order/,
  },
  {
    name: 'iterating Map keys',
    source: `const m = new Map<string, number>();\nfor (const key of m.keys()) use(key);\n`,
    message: /insertion order/,
  },
  {
    name: 'iterating Map values',
    source: `const m = new Map<string, number>();\nfor (const value of m.values()) use(value);\n`,
    message: /insertion order/,
  },
  {
    name: 'iterating Map entries',
    source: `const m = new Map<string, number>();\nfor (const entry of m.entries()) use(entry);\n`,
    message: /insertion order/,
  },
  {
    name: 'forEach over a Map',
    source: `const m = new Map<string, number>();\nm.forEach(entry => use(entry));\n`,
    message: /insertion order/,
  },
  {
    name: 'spreading a Set',
    source: `const s = new Set<number>();\nexport const all = [...s];\n`,
    message: /insertion order/,
  },
  {
    name: 'spreading a Set that has no name',
    source: `export const all = [...new Set(values)];\n`,
    message: /insertion order/,
  },
  {
    name: 'sort without a comparator',
    source: `export const sorted = values.sort();\n`,
    message: /sort\(\) without a comparator/,
  },
  {
    name: 'normalize outside the seed module',
    source: `export const text = label.normalize('NFC');\n`,
    message: /only src\/core\/seed\.ts may normalize/,
  },
  ...POLICY.localeMethods.map(name => ({
    name,
    source: `export const value = a.${name}(b);\n`,
    message: new RegExp(`\\.${name}\\(\\) depends on the host's locale data`),
  })),
  ...POLICY.environmentNames.map(name => ({
    name: `the ${name} global`,
    source: `export const value = ${name};\n`,
    message: new RegExp(`${name} makes a result depend on the host`),
  })),
  {name: 'import.meta.env', source: `export const mode = import.meta.env.MODE;\n`, message: /import\.meta\.env/},
];

/** The allowed implementation of the same intent, which the rule must not reject. */
const ALLOWED: readonly Fixture[] = [
  ...POLICY.allowedMathFunctions.map(name => ({
    name: `Math.${name}`,
    source: `export const value = Math.${name}(x);\n`,
  })),
  ...POLICY.allowedMathConstants.map(name => ({
    name: `Math.${name}`,
    source: `export const value = Math.${name};\n`,
  })),
  {name: 'the kernel sine', source: `import {sin} from './math/index.ts';\nexport const value = sin(x);\n`},
  {name: 'the kernel power', source: `import {pow} from './math/index.ts';\nexport const value = pow(x, 2);\n`},
  {name: 'an index loop', source: `for (let i = 0; i < values.length; i++) use(values[i]);\n`},
  {name: 'for…of over an array', source: `for (const value of values) use(value);\n`},
  {
    name: 'Object.keys sorted by a total order',
    source: `import {sortByKeys} from './math/sort.ts';\nfor (const key of sortByKeys(Object.keys(shape), k => [k.length])) use(key);\n`,
  },
  {
    name: 'Map entries sorted by a total order',
    source: `const m = new Map<string, number>();\nimport {sortByKeys} from './math/sort.ts';\nfor (const entry of sortByKeys(m.entries(), e => [e[1]])) use(entry);\n`,
  },
  {name: 'sort with a comparator', source: `export const sorted = values.sort((a, b) => a - b);\n`},
  {name: 'normalize inside the seed module', source: `export const text = label.normalize('NFC');\n`, file: SEED_FILE},
  {name: 'a comment naming a forbidden operation', source: `// Math.sin and ** are forbidden here\nexport const value = 1;\n`},
  {name: 'a property named like a forbidden global', source: `export const shape = {process: 1, Date: 2};\n`},
];

function scan(fixture: Fixture): Finding[] {
  return scanForbiddenOperations(fixture.source, fixture.file ?? FIXTURE_FILE);
}

describe('the forbidden-operation scanner', () => {
  test.each(FORBIDDEN)('rejects $name', fixture => {
    const findings = scan(fixture);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.map(finding => finding.message).join('\n')).toMatch(fixture.message);
  });

  test.each(ALLOWED)('accepts $name', fixture => {
    expect(scan(fixture).map(finding => finding.message)).toEqual([]);
  });

  // A name added to the rule needs a fixture, and one added to the allowlist needs a decision.
  test('the rule holds the names the policy gives it, and no others', () => {
    const sorted = (names: readonly string[]): string[] => [...names].sort();
    expect(sorted(ALLOWED_MATH_FUNCTIONS)).toEqual(sorted(POLICY.allowedMathFunctions));
    expect(sorted(ALLOWED_MATH_CONSTANTS)).toEqual(sorted(POLICY.allowedMathConstants));
    expect(sorted(ALLOWED_MATH_MEMBERS)).toEqual(sorted([...POLICY.allowedMathFunctions, ...POLICY.allowedMathConstants]));
    expect(sorted(EXPLICITLY_REJECTED_MATH_MEMBERS)).toEqual(sorted(POLICY.rejectedMathMembers));
    expect(sorted(FORBIDDEN_ENVIRONMENT_NAMES)).toEqual(sorted(POLICY.environmentNames));
    expect(sorted(FORBIDDEN_PROPERTY_NAMES)).toEqual(sorted([...POLICY.localeMethods, 'normalize']));
    expect(sorted(ORDERED_OBJECT_MEMBERS)).toEqual(sorted(POLICY.orderedObjectMembers));
    expect(sorted(TOTAL_ORDER_SORTERS)).toEqual(sorted(POLICY.sorters));
  });

  // The allowlist is what makes the rule fail closed: a member added by a later ECMAScript edition
  // must not slip through because nobody wrote it down.
  test('every Math member is either allowlisted or explicitly rejected', () => {
    const unclassified: string[] = [];
    for (const name of Object.getOwnPropertyNames(Math)) {
      const member: unknown = (Math as unknown as Record<string, unknown>)[name];
      const allowed = ALLOWED_MATH_MEMBERS.includes(name);
      const rejected = EXPLICITLY_REJECTED_MATH_MEMBERS.includes(name);
      if (allowed && rejected) unclassified.push(`${name} is both allowed and rejected`);
      if (!allowed && !rejected) unclassified.push(name);
      if (typeof member === 'function' && !allowed && !rejected) unclassified.push(`${name} (function)`);
    }
    expect(unclassified).toEqual([]);
  });

  test('the rule rejects a Math member that no list names', () => {
    // Not a real member, so it is on neither list: the allowlist, not the blacklist, must reject it.
    const name = 'addedByALaterEdition';
    expect([...ALLOWED_MATH_MEMBERS, ...EXPLICITLY_REJECTED_MATH_MEMBERS]).not.toContain(name);
    const findings = scanForbiddenOperations(`export const value = Math.${name}(x);\n`, FIXTURE_FILE);
    expect(findings.map(finding => finding.message)).toEqual([`Math.${name} is not on the numeric-policy allowlist`]);
  });

  test('the seed module is the only file allowed to normalize', () => {
    expect(scanForbiddenOperations(`const t = s.normalize('NFC');\n`, SEED_FILE)).toEqual([]);
    expect(scanForbiddenOperations(`const t = s.normalize('NFC');\n`, FIXTURE_FILE).length).toBe(1);
    expect(scanForbiddenOperations(`const t = s.normalize('NFC');\n`, 'generators/1.0.0/src/seed.ts').length).toBe(1);
  });
});

describe('the ESLint rule', () => {
  const linter = new Linter();
  const config = {
    files: ['**/*.ts'],
    languageOptions: {parser: tsParser},
    plugins: {'forbidden-ops': forbiddenOps},
    rules: {'forbidden-ops/forbidden-ops': 'error'},
  } as never;

  test('reports a forbidden operation through ESLint', () => {
    const messages = linter.verify(`export const value = Math.sin(x);\n`, config, FIXTURE_FILE);
    expect(messages.map(message => message.ruleId)).toEqual(['forbidden-ops/forbidden-ops']);
    expect(messages[0]?.message).toBe('Math.sin is not on the numeric-policy allowlist');
    expect(messages[0]?.line).toBe(1);
  });

  test('reports nothing for allowed code', () => {
    expect(linter.verify(`export const value = Math.sqrt(x * x);\n`, config, FIXTURE_FILE)).toEqual([]);
  });

  test('the repository configuration enables the rule for generation code', () => {
    const entries = repoConfig as unknown as {files?: string[]; rules?: Record<string, unknown>}[];
    const generation = entries.filter(entry => entry.rules?.['forbidden-ops/forbidden-ops'] === 'error');
    expect(generation.length).toBe(1);
    // The service's own product generator is generation code too: the placeholder products it makes
    // are planet data, so the rule applies to it exactly as it would inside src/core.
    expect(generation[0]?.files).toEqual([
      'src/core/**/*.ts',
      'generators/**/*.ts',
      'src/service/products/placeholder.ts',
    ]);
  });

  // A later entry or an ignore pattern could still switch the rule off for those files, so ESLint
  // is asked what it would do with one from each place.
  test('ESLint applies the rule wherever there is generation code', async () => {
    const eslint = new ESLint({cwd: resolve(import.meta.dir, '../..')});
    for (const file of ['src/core/math/sort.ts', 'generators/1.0.0/src/seed.ts', 'src/service/products/placeholder.ts']) {
      expect({file, ignored: await eslint.isPathIgnored(file)}).toEqual({file, ignored: false});
      const {rules} = (await eslint.calculateConfigForFile(file)) as {rules: Record<string, unknown>};
      // ESLint's own way to write a rule that is on, reports errors and has no options.
      expect({file, rule: rules['forbidden-ops/forbidden-ops']}).toEqual({file, rule: [2]});
    }
  });
});
