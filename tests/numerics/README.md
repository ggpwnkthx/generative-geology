# numerics

The deterministic math kernel: its vectors, its error bounds, the forbidden-operation lint rule
and its self-test, and the kernel benchmark.

| File | What it holds |
|---|---|
| `vectors.ts` | The full vector set the tests and the cross-runtime harness hash: the core's short set plus the reduction boundaries, the domain limits and the special cases |
| `kernel.test.ts` | Exact values, canonical zeros, the behaviour at the extremes, and the error bounds `src/core/math/README.md` publishes |
| `lint-rule.test.ts` | The self-test of `tools/lint/forbidden-ops`: one fixture per forbidden name, the allowed equivalent of each, the enumeration of `Math`'s own properties, and the proof that the rule is wired into `bun run lint` |
| `selftest.test.ts` | The startup self-test, and the service's refusal to generate when it fails |
| `error-bounds.ts` | Measures the worst-case error of every kernel function against the host implementation. The numbers in `src/core/math/README.md` come from here |
| `bench.ts` | Throughput per kernel function next to the host implementation. The numbers in `docs/decisions/0001-kernel-implementation.md` come from here |

The two scripts are run by hand, not by `bun test`:

```
bun tests/numerics/error-bounds.ts
bun tests/numerics/bench.ts
```
