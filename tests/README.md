# Tests

Run everything from the repository root:

```
bun test                 # every *.test.ts under tests/
bun test tests/service   # one directory
```

The directories follow the layout suggested in BUILD_PLAN.md. Each has a README saying what
belongs in it and which sprint fills it; an empty directory is an empty README, so it stays in
git. Four directories are additions to that layout: `viewer/`, `tools/` and `client/`, which hold
the tests of those three packages, and `measure/`.

| Directory | Holds | First sprint |
|---|---|---|
| `numerics/` | Math-kernel vectors, the forbidden-operation lint rule and its self-test, the kernel benchmark | 02 |
| `cross-runtime/` | The harness that runs the core on every tested runtime, and the script that compares the reports | 01 |
| `partition/` | QSC, quadtrees, stable IDs, the brick lattice | 04 |
| `determinism/` | Seed normalization, order and cache independence | 01 |
| `service/` | The service over HTTP — worlds, products, edits, the event stream — the worker pool and the deployable bundle | 01, 03 |
| `auth/` | Sign-in, invitations, authorization, sessions | 08 |
| `regions/` | Leases, replication, routing, failure drills | 25 |
| `streaming/` | Demand-driven selection, caches, scheduling faults | 11 |
| `geology/` | Tectonics and lazy regional history | 13 |
| `drainage/` | Domains, sub-basins, refinement | 06 |
| `deposits/` | Minerals, fluids, caves | 18 |
| `persistence/` | Durable edits, compaction, tombstones, export and import | 21 |
| `contracts/` | Cross-package rules — platform independence, the canonical encoding, the protocol — and the frozen-contract conformance suite | 01, 03, 10 |
| `terrain/` | Authoritative surface, water table, bricks | 06 |
| `traces/` | Repeatable camera paths and performance traces | 03 |
| `load/` | Queues and per-user limits under load | 12 |
| `measure/` | Scripts, not tests: they measure the slice for `docs/numbers.md` | 07 |
| `client-generation/` | The client generation trial | 24 |
| `client/` | The browser client: what it asks for, what it verifies, what it caches | 03 |
| `viewer/` | Viewer smoke test, the overlay, the debug modes and the streamed slice | 01, 03, 04, 06 |
| `tools/` | Repository tools | 01 |
| `fixtures/camera-paths/` | The named camera paths and their hashes | 03 |
| `fixtures/slice/` | The hand-written slice | 06 |

Tests are hermetic: they bind to a free loopback port, build into a temporary directory and never
write to the repository.
