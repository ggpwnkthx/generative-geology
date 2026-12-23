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
