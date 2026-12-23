# Lint rules

Repository-specific lint rules live here. The forbidden-operation rule for generation code — the
`Math` allowlist and the order and environment sources of BUILD_PLAN.md, "Determinism and
persistence" — arrives in sprint 02, with its self-test in `tests/numerics/lint-rule.test.ts`.

Until then `bun run lint` runs the ESLint configuration at the repository root.
