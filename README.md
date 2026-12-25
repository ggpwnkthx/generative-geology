# Planetary geology planning package

Start with [BUILD_PLAN.md](BUILD_PLAN.md). It opens with the decisions, contracts and risks that everything else depends on.

Ownership is split three ways, and each owner wins on disagreement:

| What | Owner |
|---|---|
| Decisions, contracts, performance, risks | [BUILD_PLAN.md](BUILD_PLAN.md) |
| Milestones, as 26 sprints with testable exits | [sprints/](sprints/README.md) |
| Numbers | [docs/numbers.md](docs/numbers.md) — the only hand-edited copy; the tables in the other two documents are generated from it |

Research notes:

- [Spherical partitioning](research/01-spherical-partitioning.md): QSC, face quadtrees, diagonal creases, underground brick lattice
- [Evolutionary geology](research/02-evolutionary-geology.md): tectonics, plate-attached event frames, rock uplift, erosion tiers, ocean floor, mineral and fluid deposits, caves, plausibility metrics
- [Lazy generation and determinism](research/03-lazy-determinism.md): service and client roles, numeric policy, caches, edits
- [Hosting, transport and identity](research/04-hosting-and-identity.md): HTTP/3 over QUIC, proxy, timeouts, Dex, invitations, account linking and merging, sessions, deletion, browser caching, security checklist
- [Running in many regions](research/05-distribution.md): what is regenerated, what is replicated, home regions, write leases and version rollout

Also: [SOURCES.md](SOURCES.md) records which external work is a reference and which may be ported, with licence status; [docs/verify-before-implementing.md](docs/verify-before-implementing.md) lists the dated external claims that must be re-checked before they are relied on.

Three rules shape the prototype:

1. An authoritative service generates the planet. The browser may generate a product only when that is measurably faster and the service validates the result.
2. The same seed produces the same planet wherever the generator runs, so service regions around the world can work independently.
3. Caves are fluid deposits whose fluid has drained, produced by the same system as other deposits.

This is a research-informed implementation plan, not an implemented or benchmarked engine. Numbers marked provisional are starting points to test, not results. Sprints 01–10 are wave 1; the rest are re-estimated at the wave 1 checkpoint, once the kernel, planet-size and contract-freeze gates have been measured.

## Running it locally

The build began with [sprint 01](sprints/01-tooling-and-skeletons.md): a workspace holding the shared core, the Bun service skeleton, the Vite/Three.js viewer and the test harness. What it generates today is the hand-written slice of [sprint 06](sprints/06-slice-fixture-and-local-generation.md): one small region with a cave, a flooded cavity and a tunnel to dig. No whole planet is generated yet.

The [sprint index](sprints/README.md) records each sprint's status. `bun run dev` tests those records: its page shows the generated world beside every sprint and milestone, with a result for each acceptance item.

```
bun install
bun run dev              # the service, the generated world, and every sprint tested against it
bun run typecheck        # tsc, one project per package
bun run lint             # eslint
bun run numbers:check    # the four generated numbers tables and the sprint claims
bun run build            # dist/service and dist/viewer
bun run test             # bun test
bun run demo             # start the service, run one job through the worker pool
bun run demo:02          # the sprint 02 demo: self-test, two engines, kernel, lint rule
bun run demo:03          # the sprint 03 demo: encoding, a product over HTTP, edits, the stream, camera paths
bun run demo:04          # the sprint 04 demo: projection, ownership, neighbours, brick IDs, creases, debug modes
bun run demo:06          # the sprint 06 demo: the slice generated, dug, saved, forgotten, reloaded and compared
bun run dev:service      # http://127.0.0.1:8787/health
bun run dev:viewer       # http://localhost:5173/
```

Requires Bun 1.5.0. With both dev servers running, the viewer proxies `/api` to the service and shows its health in the overlay.

`bun run dev` starts both dev servers with their output prefixed, prints where the project is at —
the branch, the sprint statuses read from `sprints/README.md`, the sprints ready to start, and the
startup self-test on this machine — waits until the service answers `/health`, then prints the URLs
to open. It then runs typecheck, lint, the numbers check, the build and the tests, about half a
minute in all, and the page shows them beside the checks it runs itself. Ctrl-C stops everything. It reads `PGS_HOST` and `PGS_PORT` like the service does, and the viewer's proxy follows
them; `PGS_PORT=9000 bun run dev` moves the whole stack. If the port is already taken it says so
and starts nothing.

| Path | What it is |
|---|---|
| [src/core/](src/core/README.md) | The shared deterministic core. Imports nothing from Bun, the browser or the network |
| [src/core/math/](src/core/math/README.md) | The deterministic math kernel, with the accuracy each function is measured at |
| [tools/lint/](tools/lint/README.md) | The forbidden-operation rule for generation code |
| [src/protocol/](src/protocol/README.md) | The wire protocol shared by the service and the client |
| [src/service/](src/service/README.md) | The authoritative Bun service |
| [src/client/](src/client/README.md) | The browser client: requests, verification, cache and timing |
| [src/viewer/](src/viewer/README.md) | The browser viewer |
| [tools/](tools/) | Numbers sync, the service build, the sprint demos, and the host half of the sprint board |
| [tests/](tests/README.md) | The test harness |
| [docs/reference-hardware.md](docs/reference-hardware.md) | The machine the measurements are taken on |
