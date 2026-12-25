import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import forbiddenOps from './tools/lint/forbidden-ops/index.ts';

// Repository-specific rules live in tools/lint and join this configuration as they land. The
// forbidden-operation rule for generation code arrived in sprint 02: it is an allowlist of `Math`
// members plus the order and environment sources of BUILD_PLAN.md, "Determinism and persistence",
// and its self-test is tests/numerics/lint-rule.test.ts.
export default tseslint.config(
  {ignores: ['dist/**', 'node_modules/**', 'spikes/**', 'generators/*/build/**', 'generators/*/tmp/**']},
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      eqeqeq: 'error',
      'no-implicit-coercion': 'error',
      'prefer-const': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', {fixStyle: 'inline-type-imports'}],
      '@typescript-eslint/no-unused-vars': ['error', {argsIgnorePattern: '^_', varsIgnorePattern: '^_'}],
    },
  },
  {
    // Generation code — the shared core and every generator bundle source — may use only the
    // operations the numeric policy allows. Anything else fails the build here, so a forbidden
    // operation cannot reach a planet even if a review misses it. The service generates nothing of
    // its own: it calls the core, and its registries and caches may read the clock they measure with.
    files: ['src/core/**/*.ts', 'generators/**/*.ts'],
    plugins: {'forbidden-ops': forbiddenOps},
    rules: {'forbidden-ops/forbidden-ops': 'error'},
  },
  {
    // Scripts and tests print their results.
    files: ['tools/**/*.ts', 'tests/**/*.ts', '.github/scripts/**/*.ts'],
    rules: {'no-console': 'off'},
  },
);
