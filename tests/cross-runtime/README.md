# Cross-runtime harness

The same core source must give the same bytes on every tested runtime and processor. This
directory runs the core and records what it produced; CI runs it on four legs — Bun and Node, on
x64 and ARM64 — and fails when a row disagrees, a leg is missing, or the harness grows a row
nobody has classified.

```
bun  tests/cross-runtime/harness.ts > out/cross-runtime.json
node tests/cross-runtime/harness.ts > out/cross-runtime.json
bun  tests/cross-runtime/compare.ts out/cross-runtime-*/cross-runtime.json
```

`cross-runtime.test.ts` runs the Bun and Node legs on the local machine as part of `bun test`.

The skeleton hashes the seed normalization, which is the only core code that exists. Sprint 02
adds the math-kernel vectors and the browsers. Node is the V8 representative — Bun is
JavaScriptCore — so a disagreement between the two is a real engine difference, not a
configuration difference.
