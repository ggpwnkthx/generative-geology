# Spikes: throwaway, never shipped

**Nothing in this directory ships, and nothing outside it may import from it.** It is excluded from
the workspaces, the build, the repository typecheck and lint, and `bun test` finds no test here.
`tests/tools/spikes.test.ts` fails if something starts to depend on it.

Sprint 05 asks for a realistic *workload*, not believable geology. The code exists to be timed; the
numbers and the decision in
[docs/decisions/0002-planet-size.md](../docs/decisions/0002-planet-size.md) are what survive. It
stays in the repository only until the ARM64 run of `.github/workflows/timing-spike.yml` has been
recorded there. Then delete this directory, the workflow, `tests/tools/spikes.test.ts` and the
note about spikes in `.gitignore`. Do not copy any of it into `src/core`.

| Path | What it times |
|---|---|
| `sim-timing/` | World creation: the 125-step global simulation, the infrequent expensive steps, the finishing stage and the snapshot |
| `refine-timing/` | The inner loops of one domain and one sub-basin refinement job |
| `shared/` | The neighbour index, the heap, the noise and the clocks both use |
| `run-all.ts` | Runs every configuration in a process of its own, repeats it, and writes medians and spreads |

```
bun spikes/run-all.ts --out out                 # everything, as recorded in 0002 (about 6 minutes)
bun spikes/run-all.ts --out out --quick         # a smoke run at tiny sizes (seconds)
bun spikes/sim-timing/main.ts --samples 250000  # one configuration, JSON on stdout
bun spikes/refine-timing/main.ts --kind domain
bunx tsc -p spikes                              # typecheck by hand
```

The workload files (everything except `main.ts`, `run-all.ts` and `shared/clock.ts`) keep to the
numeric policy — the `Math` allowlist and the kernel in `src/core/math` — because its cost is part
of what is being measured.
