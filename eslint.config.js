import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Repository-specific rules live in tools/lint and join this configuration as they land; the
// forbidden-operation rule for generation code arrives in sprint 02.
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
    // Scripts and tests print their results.
    files: ['tools/**/*.ts', 'tests/**/*.ts', '.github/scripts/**/*.ts'],
    rules: {'no-console': 'off'},
  },
);
