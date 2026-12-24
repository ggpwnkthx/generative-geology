# Lint rules

Repository-specific lint rules live here and join the flat configuration at the repository root, so
`bun run lint` enforces them.

## forbidden-ops

`forbidden-ops/` is the numeric policy of BUILD_PLAN.md, "Determinism and persistence", as a lint
rule. It is registered for `src/core/**/*.ts` and `generators/**/*.ts` — generation code and every
generator bundle source — and it is fail closed:

- **Math allowlist.** Generation code may use `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul`,
  `Math.fround` and the exactly specified constants `E`, `LN2`, `LN10`, `LOG2E`, `LOG10E`, `PI`,
  `SQRT1_2`, `SQRT2`. Every other `Math` member is rejected, including members no list names
  (`log2`, `log10`, `expm1`, `log1p`, `asinh`, `acosh`, `atanh`, `f16round`, `sumPrecise`) and any
  member a later ECMAScript edition adds. Using `Math` as a value, or through `Math[…]`, is
  rejected as well, and so are the `**` and `**=` operators.
- **Order sources.** `for…in`; `Object.keys`, `values` and `entries` unless the call is a direct
  argument of `sortNumbers` or `sortByKeys`; iterating a `Map` or `Set` — with `for…of`, `forEach`
  or a spread — unless it is sorted by one of those sorters; `sort()` without a comparator;
  `String.prototype.normalize` outside `src/core/seed.ts`; `localeCompare` and `toLocaleString`.
- **Environment sources.** `Date`, `performance`, `process`, `Bun`, `Deno`, `navigator`, `os`,
  `Intl`, `globalThis` and `import.meta.env`.

The named blacklist in BUILD_PLAN.md exists to explain the mistakes people make; the rule does not
consult it. `scan.ts` holds the policy, `index.ts` turns its findings into ESLint reports, and
`tests/numerics/lint-rule.test.ts` proves the rule still fires on every forbidden name — one test
per name, so a rule that quietly stops firing fails the build — and that it accepts the allowed
equivalent of each. The names are written out again there, so a change to the policy is made in both
files. That test also enumerates `Math`'s own properties at test time and fails on a member that is
neither allowlisted nor explicitly rejected.

The scan is syntactic. It cannot see through a helper that returns a `Map`, and it does not try: a
false positive in generation code costs a rewrite, while a missed insertion-order iteration costs a
planet that differs between two regions. The order-independence tests in `tests/determinism` cover
what a syntactic rule cannot.
