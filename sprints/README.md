# Sprints

`BUILD_PLAN.md` is the source of truth for decisions, contracts and risks. This directory turns its 11 milestones into 26 sprints, each ending in a demoable state with named artifacts and a testable definition of done.

Ownership is split three ways: `BUILD_PLAN.md` owns decisions, contracts, performance and risks; this directory owns the milestones, through each sprint's *Acceptance* section; [docs/numbers.md](../docs/numbers.md) owns the numbers.

## How to read a sprint file

| Section | Meaning |
|---|---|
| **Status** | In the header of each sprint file, and in the index below: *not started*, *in progress*, or *complete* with the closing date. |
| **Goal** | One sentence: the state the world is in when the sprint ends. |
| **Deliverables** | Concrete artifacts — packages, endpoints, fixtures, tests, decision records — with the path they live at. |
| **Acceptance** | The checks that close the sprint. Items marked *(BUILD_PLAN …)* are milestone exit tests, reworded but not weakened. |
| **Completion record** | Added when the sprint closes: the commits and the run that closed it, the evidence for each deliverable and acceptance item, and what is carried forward. It records what was checked; it does not relax anything above it. |
| **Numbers** | Rows of the provisional numbers table this sprint estimates, confirms or re-checks. A claim is a line beginning `Estimates:`, `Confirms:` or `Re-checks:` that names rows with their exact quantity names in backticks; any other line claims nothing. `tools/numbers/sync.ts` checks these claims against `docs/numbers.md` in both directions. |
| **Out of scope** | Work that is deliberately deferred, and to which sprint. |

Every sprint keeps the cross-cutting rules below. Nothing in a sprint file overrides `BUILD_PLAN.md`; if the two disagree, `BUILD_PLAN.md` wins and the sprint file is corrected. A sprint may reword a milestone exit item but never weaken it, and an exit item that no sprint covers is a gap in the sprint plan, not a relaxation of the milestone.

## Index

| # | Sprint | Milestone | Depends on | Ends with | Status |
|---|---|---|---|---|---|
| 01 | [Tooling, workspaces and skeletons](01-tooling-and-skeletons.md) | 1 | — | Repo builds, tests and lints on x64 and ARM64; reference hardware recorded | complete, 2026-12-23 |
| 02 | [Deterministic math kernel and hash harness](02-deterministic-math-kernel.md) | 1 | 01 | Kernel hashes match on every tested runtime; TypeScript-vs-WebAssembly decided | complete, 2026-12-24 |
| 03 | [Protocol, canonical encoding, instrumentation](03-protocol-encoding-instrumentation.md) | 1 | 01, 02 | A product can be requested, hashed, drawn and timed end to end | complete, 2026-12-24 |
| 04 | [Partition, IDs and coordinate contract](04-partition-and-ids.md) | 2 | 02 | QSC, quadtrees, brick lattice and stable IDs pass their tests | complete, 2026-12-25 |
| 05 | [Global simulation timing spike](05-global-simulation-timing-spike.md) | 2 | 02, 04 | Sample count and history length decided from measurements | complete, 2026-12-25 |
| 06 | [Slice fixture and local generation path](06-slice-fixture-and-local-generation.md) | 3a | 03, 04 | The hand-written slice generates, draws, saves and reloads locally | complete, 2026-12-25 |
| 07 | [Slice verification (3a exit)](07-slice-verification.md) | 3a | 06 | Every 3a exit item passes; 3a numbers confirmed | complete, 2026-12-25 |
| 08 | [Hosted service, transport and identity](08-hosted-service-and-identity.md) | 3b | 03 | Proxy with HTTP/3, Dex sign-in, invitations, caps, authorization | not started |
| 09 | [Hosted slice verification (3b exit)](09-hosted-slice-verification.md) | 3b | 07, 08 | Every 3b exit item passes; applicable security checklist green | not started |
| 10 | [Contract freeze and practice bundle](10-contract-freeze.md) | freeze | 07, 09 | Contracts frozen with conformance tests; practice bundle loads and matches golden hashes | not started |
| 11 | [Demand-driven selection on the client](11-client-selection-and-cache.md) | 4 | 10 | Client requests what the view needs, with parent fallback and an edited-product index | not started |
| 12 | [Service scheduling, budget, network faults](12-service-scheduling-and-faults.md) | 4 | 11 | Jobs per view measured; delay, loss, blocked UDP and dropped connections handled | not started |
| 13 | [Tectonic world-creation core](13-tectonic-world-creation.md) | 5 | 05, 10 | Plates, crust, boundaries and the event log produce a stable snapshot | not started |
| 14 | [Coarse climate, drainage, domains, river levels](14-coarse-drainage-and-domains.md) | 5 | 13 | Global snapshot with domains and river-level histories passes its exit tests | not started |
| 15 | [Lazy regional history](15-lazy-regional-history.md) | 6 | 13 | Regional descriptors come out order-independent and continuous across boundaries | not started |
| 16 | [Domain and sub-basin refinement](16-domain-and-sub-basin-refinement.md) | 7 | 14, 15 | Both refinement jobs run within budget and join without ridges | not started |
| 17 | [Water table, coast, local detail, authoritative surface](17-water-table-and-authoritative-surface.md) | 7 | 16 | Shoreline and seabed joins clean; collision height identical at every distance | not started |
| 18 | [Deposit framework: stratigraphy, materials, assays](18-deposit-framework.md) | 8 | 15, 17 | One deposit descriptor drives minerals, fluids and cavities | not started |
| 19 | [Caves, fluids and cave-level substeps](19-caves-and-fluids.md) | 8 | 14, 17, 18 | Research note 02 scenarios pass; expert review recorded | not started |
| 20 | [Bricks, heightfield handoff, fluid bodies](20-bricks-and-fluid-bodies.md) | 9 | 17, 19 | Digging is crack-free and fluid bodies settle to one level | not started |
| 21 | [Durable edits, compaction, browser queue](21-durable-edits-and-compaction.md) | 9 | 09, 20 | Edits survive restarts, retries and compaction; export and import work | not started |
| 22 | [Digging and persistence exit](22-digging-and-persistence-exit.md) | 9 | 20, 21 | Every milestone 9 exit item passes | not started |
| 23 | [Traces, profiling, optimization, limits](23-traces-optimization-and-limits.md) | 10 | 22 | Every number in the table is met; full security checklist and backup restore pass | not started |
| 24 | [Client generation trial and first release](24-client-generation-trial-and-release.md) | 10 | 23 | First permanent generator bundle; accounts open beyond invited users | not started |
| 25 | [Multi-region foundation](25-multi-region-foundation.md) | 11 | 24 | Second region serving identical hashes; leases, replication and routing in place | not started |
| 26 | [Region failure drills (11 exit)](26-region-failure-drills.md) | 11 | 25 | Region loss, cut-off and altered-generator drills pass | not started |

## Gates

Four points decide things that later sprints cannot cheaply undo.

| Gate | Sprint | Decision |
|---|---|---|
| G1 Numerics | 02 | TypeScript kernel is fast enough, or the kernel moves to WebAssembly for both service and client. |
| G2 Planet size | 05 | 500,000 or 250,000 global samples, history length, and whether a WebAssembly core is needed. The refinement inner loops are measured here too, because that job runs on the request path. Domains must be settled before the freeze. |
| G3 Contract freeze | 10 | Projection, numeric, encoding, quantization, cache-key, ID, revision and edit-schema contracts stop moving. Afterwards a change is a new `generatorVersion`. |
| G4 First release | 24 | The first permanent bundle ships. Worlds stop being disposable; accounts open. |

## Checkpoints

Two points decide whether the rest of the plan is still the right plan.

| Checkpoint | After | Decision |
|---|---|---|
| Wave 1 go/no-go | 10 (G3) | Re-estimate sprints 11–26 with the measured kernel speed, sample count, refinement cost and jobs per view, and decide whether to continue as planned. |
| Geology go/no-go | 14 | The plausibility metrics and the first expert review decide whether the global model and the river-level histories are sound enough to build caves and deposits on. |

Sprints 01–10 are wave 1. Their cost is bounded and their gates are the ones that can move everything after them, so the later waves are committed only once wave 1 has been measured.

## Parallel work

- **08 runs alongside 06 and 07.** Hosting, transport and identity do not depend on geology. The real Discord sign-in test starts alongside 3a, because Discord's responses may not suit Dex's generic connector.
- **15 runs alongside 14.** The event index and regional descriptors need the event log from 13, not the drainage graph.
- **25's write-lease store may be stood up before 24.** Region rollout itself waits for released bundles.

## Definition of done, every sprint

- `typecheck`, `lint`, `build` and `test` pass on x64 and ARM64.
- No forbidden operation enters generation code; the lint rule from sprint 02 covers all of `src/core` and any generator bundle source, and fires on each forbidden name individually.
- Golden hashes are updated when, and only when, core output intentionally changes — and the change is recorded with its reason.
- `docs/numbers.md` is updated for every row this sprint confirms or revises, with the measured value, the reason and the source; the generated tables in `BUILD_PLAN.md` and this file are regenerated and CI is green; and this sprint's *Numbers* section names only rows whose *Estimated in* or *Confirmed in* column includes this sprint, which the sync tool checks.
- After sprint 10: no frozen contract changes — projection, numeric, encoding, quantization, cache-key, ID, revision, edit schema — and no released bundle in `generators/` is edited.
- No client product generation outside `src/client/generation-trial`, and none at all before sprint 24. From sprint 10, `src/client/generators` may load a bundle and run the startup self-test for the cross-runtime harness and the trial only; an import-graph test fails if viewer, selection, cache, request or edit-queue code imports either directory.
- No `dev`-profile world is exported, shared, opened after release, or compared against `release` hashes.
- The sprint's demo is reproducible from a clean checkout with one command, recorded in the sprint file or the README.

## Where the numbers get settled

[docs/numbers.md](../docs/numbers.md) is the only hand-edited copy of the numbers table. Each row names the sprint that estimates it and the sprint that confirms it, and records the measured value, the reason and the source once confirmed. The two tables below are generated from it by `tools/numbers/sync.ts`, and CI fails when a generated copy is stale. The same tool checks the sprint files in both directions: a row whose columns name a sprint that does not claim it, or a sprint whose *Numbers* section claims a row it does not own, fails CI. A number may change; leaving one undefined may not; a row whose value cannot yet be stated is marked *Definition pending* and names its owner and the sprint that must settle it. The profiles table there states what the `dev` profile relaxes, so a figure measured on a `dev` world is never read as a `release` figure.

<!-- numbers-table:begin generated from docs/numbers.md; do not edit -->
| Quantity | Provisional value | Estimated in | Confirmed in |
|---|---|---|---|
| Planet radius | 6,371 km | — | 07 |
| History | 250 million years in 125 steps of 2 million years | 05 | 14 |
| Cave-level substeps | Up to 4 pauses within each 2-million-year step | — | 19 |
| Global samples | 500,000 (~32 km spacing); 250,000 (~45 km) only if the ARM64 timing or the real simulation misses the world-creation limit; `dev` profile at 60,000 | 05 | 14 |
| Drainage domain | ~32 global samples (~32,000 km²), refined at ~1.1 km: ~27,000 samples | — | 07 |
| Sub-basin | ~1,000 km², refined at ~140 m: ~52,000 samples | — | 07 |
| Coastal domains | Seabed out to ~200 m depth, at least 1 and at most 2 global samples beyond the shore | 07 | 14 |
| Tier cut-offs | Domain from patch level 6, sub-basin from level 8 at `release`; the levels are profile parameters derived from each profile's declared amplitude limits | — | 07 (`dev`), 14 (`release`) |
| Formation cell | QSC level 7 (~72 km) in the event's crust frame | — | 07, re-checked in 15 |
| Render patch | 64 × 64 quads; finest level 17 (~70 m patch, ~1.1 m quads) | — | 07 |
| Excavation brick | 32³ voxels at 0.5 m (16 m per side); one lattice level | — | 07 |
| Smallest cave passage | 2 m wide (4 voxels); smaller voids are recorded as rock porosity | — | 07, re-checked in 19 |
| Runtimes tested | Bun on x64 and ARM64; current desktop Chrome, Firefox and Safari | 01 | 02 |
| Reference connection | 50 ms round trip, 50 Mbit/s; also tested with 1% packet loss and with UDP blocked | — | 09 |
| Frame time | p99 ≤ 16.7 ms and no frame over 50 ms, with ≤ 4 ms of main-thread streaming work | 07 (slice), 09 (hosted) | 12 |
| Patch request to drawable | p95 ≤ 200 ms generated, ≤ 120 ms from service cache, ≤ 20 ms from client memory; measured with regional data ready — a first visit to a sub-basin needs its refinement job first, and parent terrain is shown meanwhile | 09 | 12 |
| Drainage refinement | p95 ≤ 500 ms per domain and ≤ 500 ms per sub-basin; a first visit may need both; parent terrain shown meanwhile | 05 (inner loops), 07 (slice), 16 (job) | 17 |
| New view, nothing cached | Complete coarse view p95 ≤ 1 s; everything in view fully refined p95 ≤ 5 s, however many domains and sub-basins it needs; surroundings follow in the background | 12 | 17 |
| Edit to updated mesh | p95 ≤ 200 ms including the round trip when playing near the home region; ≤ 500 ms when 200 ms away from it, with the rebuilt products returned in the edit response | 09 | 22, and a real distant region in 26 |
| Maximum edit reach | At most 8 bricks (a 32 m cube) per operation; a larger reach is split into several edits | 09 | 22 |
| Rebuilt-products radius | 48 m around the player: the 32 m maximum reach plus one 16 m brick of halo | 09 | 22 |
| Continuous digging | About 100 ms of digging per edit; at most 8 edits awaiting an answer | 09 | 22 |
| Edit retry window | 30 days | — | 21 |
| Tombstone purge age | 60 days (the 30-day retry window plus 30 days), then purged by a scheduled job; until then the world counts against the cap | — | 21 |
| Idle timeouts | Service 180 s, proxy to service 60 s; event stream exempt, with a keep-alive message every 20 s | — | 09 |
| Per-user caps | 8 refinement jobs at once, 1 world creation at a time, 5 worlds | 09 | 23 |
| Per-user egress budget | 2 GB per hour sustained, bursts to 9 GB; the first knob the cost ceiling turns, ahead of the refinement cap | 09 | 23 |
| Cost per active user-hour, marginal | Target ≤ $0.10; ceiling $0.20, measured as a rolling weekly p95 over sessions in which the service generated or transferred something | 09 | 23 |
| Cost per user-hour at the caps | ≤ $0.75; a breach means the caps are wrong, not that the estimate was | 09 | 23 |
| Cost per idle-connected hour | ≤ $0.02 marginal | 09 | 23 |
| Cost per world creation | ≤ $0.10 per world, all-in | 09 | 14 |
| Fixed infrastructure | ≤ $400 per month for the prototype | 09 | 23 |
| Copy delay to another region | p95 ≤ 5 s; alert at 10 s | — | 25 |
| Write lease | 30 s, renewed every 10 s | — | 25 |
| Download while travelling | p95 ≤ 20 Mbit/s | — | 12 |
| World creation | ≤ 10 min, with progress and cancel | 05 | 14 |
| Global snapshot | ≤ 200 MB | 05 | 14 |
| Mass-balance tolerance | Definition pending: to be set from the measurement noise of the coarse erosion budget; owner sprint 14 | — | 14 |
| Plausibility targets | Definition pending: calibration ranges to be stated in decision record 0006; owner sprint 13 | — | 14 |
| Resident generated data | ≤ 1.5 GB on the client; ≤ 4 GB per active world on the service | 12 | 23 |
<!-- numbers-table:end -->

**Derived constraints.** Rows that constrain each other, so neither is checkable alone. A breach is a decision recorded in the sprint that owns it, not a tuning exercise.

<!-- derived-constraints:begin generated from docs/numbers.md; do not edit -->
| Constraint | Follows from | Decided in |
|---|---|---|
| A view needing more than ~80 refinement jobs cannot meet the 5 s fully refined target: 8 concurrent jobs at 500 ms each finish about 16 jobs per second | Per-user caps, drainage refinement, new view | 12 |
| The 500 ms distant-edit target leaves about 250 ms for rebuild, serialization and transfer, because forwarding costs about 25 ms plus 100 ms each way | Edit to updated mesh, rebuilt-products radius | 22, 26 |
| A domain job of ~27,000 samples in 500 ms is about 18 µs per sample, which is the tightest per-sample budget in the plan; the 500 ms covers routing and accumulation over the domain's own samples, interpolation of the global model into them, and the detail noise evaluated for them, so the sprint 05 micro-spike must time all three | Drainage domain, drainage refinement | 05 |
<!-- derived-constraints:end -->

## Suggested cadence

Two-week sprints, one demoable increment each. Durations are deliberately not estimated per sprint: reference hardware is only recorded in sprint 01, and the sample-count, kernel and refinement decisions in 02 and 05 can move later work. Estimate wave 1 (sprints 01–10) now, and re-estimate waves 2 and 3 at the wave 1 checkpoint with the measured numbers in hand.
