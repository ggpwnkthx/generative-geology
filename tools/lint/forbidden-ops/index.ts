// The forbidden-operation rule, as an ESLint plugin.
//
// The policy itself lives in scan.ts so that the self-test can call it on a fixture string; this
// file only turns its findings into ESLint reports. The rule is registered for `src/core` and for
// generator bundle sources in the repository's eslint.config.js, which is what makes
// `bun run lint` enforce it.
import type {Rule} from 'eslint';
import {scanForbiddenOperations} from './scan.ts';

export const forbiddenOpsRule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbids Math members outside the numeric-policy allowlist and sources of order or environment in generation code',
    },
    schema: [],
  },
  create(context) {
    return {
      // The scan is whole-file, so it runs once and reports every finding with its own position.
      Program() {
        for (const finding of scanForbiddenOperations(context.sourceCode.text, context.filename)) {
          context.report({loc: {line: finding.line, column: finding.column}, message: finding.message});
        }
      },
    };
  },
};

/** The plugin object the flat configuration registers as `forbidden-ops`. */
export const forbiddenOpsPlugin = {
  rules: {'forbidden-ops': forbiddenOpsRule},
};

export default forbiddenOpsPlugin;
export {
  ALLOWED_MATH_CONSTANTS,
  ALLOWED_MATH_FUNCTIONS,
  ALLOWED_MATH_MEMBERS,
  EXPLICITLY_REJECTED_MATH_MEMBERS,
  FORBIDDEN_ENVIRONMENT_NAMES,
  FORBIDDEN_PROPERTY_NAMES,
  isSeedOwner,
  ORDERED_OBJECT_MEMBERS,
  scanForbiddenOperations,
  TOTAL_ORDER_SORTERS,
  type Finding,
  type FindingKind,
} from './scan.ts';
