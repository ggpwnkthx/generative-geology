# Planetary geology: build plan

> **Status.** This document is the reference for decisions, contracts and risks. Execution is planned in [sprints/](sprints/README.md): 26 sprints, each with named deliverables and a testable definition of done, mapped to the milestones below.
>
> **Ownership.** Each section has exactly one owner, and the owner wins on disagreement:
>
> | Section | Owner | On disagreement |
> |---|---|---|
> | Objective, Decisions, Scope, Performance contract, Data and API, Determinism and persistence, Main risks | this document | the sprint file is corrected |
> | Milestones | [sprints/](sprints/README.md) — each sprint's *Acceptance* carries the exit items | the sprint file is corrected; a sprint may reword an exit item but never weaken it, and an exit item no sprint covers is a gap in the sprint plan |
> | Numbers | [docs/numbers.md](docs/numbers.md) — the only hand-edited copy | the numbers table and the derived-constraints table in this document and in `sprints/README.md` are generated from it and are corrected by regenerating them |
>
> The Milestones section below is the normative statement of each milestone's exit test. The sprint files carry the same items as *Acceptance* and may reword them but never weaken them, so an exit item that no sprint covers is a gap in the sprint plan. The Provisional numbers section is a generated snapshot of `docs/numbers.md` and is corrected by regenerating it, never by editing it here.
>
> The Decisions, Data and API, Determinism and persistence sections have no other home yet. They become `docs/contracts/*` at the contract freeze (sprint 10), after which this document can be reduced to Objective, Decisions, Scope and Risks, or retired. Main risks becomes `docs/risks.md` at the same point rather than a contract, because a risk has no version identifier and no conformance suite.

## Objective
Build a Bun + TypeScript generation service and a Vite/Three.js browser viewer. A planet has a compact, versioned global tectonic history, but high-resolution surface and underground data are generated only for active consumers. Equal-area QSC cells identify surface regions, quadtree patches are render units, and sparse 3D bricks hold caves and excavations. Refer to research/ for algorithm choices and sources.

A globally coherent evolutionary history cannot generally be computed from just a visible patch: plate interactions and drainage have nonlocal dependencies. Generate a bounded, coarse global model once and query it for local detail. Realism means geological plausibility, not a predictive Earth simulator.

## Decisions
| Topic | Decision |
|---|---|
| Generation | An authoritative Bun service generates all planet data. Client generation is off by default and follows the rule below. |
| Hosting | Internet-hosted first; the same service also runs locally for development. |
| Regions | The prototype launches in one region, but its contracts support many. Any region generates any planet; each world has one home region that orders its edits, and only while it holds a write lease. |
| Transport | Ordinary HTTP requests carried by HTTP/3 over QUIC, with automatic fallback to HTTP/2 or HTTP/1.1. No WebSocket or WebTransport. |
| Edit durability | The database writes each edit to two copies in its home region before confirming it. Losing that whole region may lose the last few seconds of edits, or up to about 40 seconds if it was cut off first. |
| Identity | Dex brokers sign-in and presents one OpenID Connect issuer to the service. GitHub and Discord at launch; more can follow. The browser holds only a session cookie. Until the milestone 10 release, creating an account needs an invitation. |
| Players | One active player per world. The service orders and applies every edit. Multiplayer would also need a finer conflict check, because the one planned here covers the whole world. |
| Reproducibility | Bitwise-identical planet data for the same seed on any runtime, operating system or processor. |
| Caves | Fluid deposits that have drained. One deposit system covers ore, water, lava and caves. |
| Event coordinates | Plate-attached (crust) coordinates plus plate rotation history, indexed by present-day position. Each feature belongs to the cell where it formed, so both sides of a later rift find the same feature. |
| Vertical movement | Rock uplift is recorded at every step, separately from surface elevation, because caves rise with the rock. |
| Erosion | Coarse erosion and deposition run inside the global time loop. Later stages refine them and never contradict them. |
| Detail tiers | Global (~32 km), domain (~1.1 km), regional (~140 m), local (~1 m). A render patch's level alone decides which tiers it uses. The cut-off levels are profile parameters derived from that profile's declared amplitude limits; the derivation rule, not the levels, is what the contract freeze fixes. |
| Ocean floor | Coastal domains include the shallow seabed beside them. Open seabed is the global model plus directional noise and needs no refinement jobs. |
| Authoritative surface | One fixed-detail height function, independent of camera and LOD, plus the volume function where caves or digging open the ground. Collision, digging and saves use only these. |
| Underground frame | Planet-fixed Cartesian brick lattice, so bricks have no cube-face seams. |
| Brick lattice | One level in the prototype: 16 m bricks of 32^3 voxels at 0.5 m, with no coarser bricks. The ID keeps a reserved level field fixed at 0, so a later hierarchy is a new generatorVersion rather than a change of ID width. |
| Parameter profiles | Each generatorVersion ships two named parameter sets, `release` and `dev`, in the same bundle. The profile is part of the descriptor and therefore of planetId, so a `dev` world is a different planet. `dev` relaxes global spacing and domain area so that a domain still holds at least 16 global samples and a domain job still costs about 27,000 samples; the profiles table in `docs/numbers.md` states both profiles. Its amplitude limits, and therefore its tier cut-off levels, differ from `release`. `dev` worlds are disposable: labelled as such, never exported or shared, and not openable after the first release. |
| Seed normalization | The core owns one pure normalization function. The service calls it once at world creation and stores the normalized bytes beside the original text. No generation path normalizes again. |
| World deletion | Owner-only, with a tombstone that outlives the edit retry window, so a stale client cannot resurrect a deleted world by resending an edit. A tombstoned world still counts against the world cap until it is purged. |
| Edit schema | Every edit carries a schemaVersion. The service validates it and preserves it in the log, checkpoints and exports. An edit that was decided before gets its recorded outcome whatever its version. Any other edit of an unknown version is not applied, and is answered so that the client keeps it. |
| Browser caching | World-scoped responses are sent `Cache-Control: private, no-store`, because the browser's own cache is consulted before any request reaches the service. Only planet-scoped, unedited products may be cached for longer, and only in a private cache until shared caching is decided. |
| Contract freeze | Projection, numeric, encoding, quantization, cache-key, ID, revision and edit-schema contracts freeze after both parts of the vertical slice (milestones 3a and 3b), not before. |
| Edited products | Each is keyed by the last edit that affected it, not by the world's latest edit. |
| Generator releases | Each generatorVersion ships as a frozen, hashed bundle. Released bundles are never edited. The first release is in milestone 10; all earlier worlds are disposable. |

### When the client may generate
Every product type (patch, brick, feature set and so on) starts as service-only. The client may generate a type only if all of these hold:

1. **Same generator.** It runs the same core and generatorVersion as the service and has passed the startup self-test.
2. **Faster.** On that device and connection, its measured p95 time to a usable result, including fetching inputs, beats the service's p95. Otherwise the type returns to service-only.
3. **Validated.** The service generates the product independently and sends its content hash. A hash supplied by the client is never accepted as proof.

Until the hash matches, a client result is provisional. The client draws it immediately, but must not use it for collision, edits, saves, disk caching or as input to other generation. On a mismatch, replace it with the service's data, log both hashes and disable that type for the session.

Validation means the service does the same work anyway. Client generation can reduce waiting and bandwidth, but not service load. Lighting, fog, camera movement and drawing received data are not generation; meshing is, and follows this rule.

### Scope of the prototype
Included: static oceans at a fixed present-day sea level over a simple ocean floor, a simple precipitation model that drives drainage, flooded and drained solution caves, lava tubes, and sign-in with private worlds. Deferred: simultaneous players, sharing worlds, moving a world's home region automatically, weather, waves, flowing-water simulation, rerouting rivers after digging, detailed ocean-floor landforms, and caves with other origins such as sea caves.

## Provisional numbers
These make the plan testable. Sizes and sample counts are generator parameters, so changing one creates a different planet; the `dev` profile is a separate planet for the same reason, at a coarser spacing and a larger domain area, because 60,000 global samples cannot hold both release invariants at once (see Decisions, and the profiles table in [docs/numbers.md](docs/numbers.md)). Milestone 1 records reference hardware for both service and client. History, global samples and the sizes of domains, sub-basins, formation cells, patches and bricks must be settled before the contract freeze; tier cut-off levels are profile parameters, so what freezes is the rule that derives them from declared amplitude limits. Changing a number is allowed; leaving it undefined is not.

**These tables are generated snapshots.** The only hand-edited copy is [docs/numbers.md](docs/numbers.md), which adds the measured value, the reason and the source trace to each row and holds the profiles table and the source notes. `tools/numbers/sync.ts` (sprint 01) regenerates the two tables below and the two in `sprints/README.md`, and CI fails when a generated copy is stale. Do not edit them here; edit `docs/numbers.md` and regenerate. Both tables name sprints, not milestones. The same tool checks the sprint files in both directions: a row whose columns name a sprint that does not claim it, or a sprint whose *Numbers* section claims a row it does not own, fails CI.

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

**Derived constraints.** Rows that constrain each other, so neither is checkable alone. A breach of one is a decision recorded in the sprint that owns it — raise the refinement cap, cut per-job cost, widen the visible-error limit for distant terrain, or state a wider rebuilt-products radius — not a tuning exercise.

<!-- derived-constraints:begin generated from docs/numbers.md; do not edit -->
| Constraint | Follows from | Decided in |
|---|---|---|
| A view needing more than ~80 refinement jobs cannot meet the 5 s fully refined target: 8 concurrent jobs at 500 ms each finish about 16 jobs per second | Per-user caps, drainage refinement, new view | 12 |
| The 500 ms distant-edit target leaves about 250 ms for rebuild, serialization and transfer, because forwarding costs about 25 ms plus 100 ms each way | Edit to updated mesh, rebuilt-products radius | 22, 26 |
| A domain job of ~27,000 samples in 500 ms is about 18 µs per sample, which is the tightest per-sample budget in the plan; the 500 ms covers routing and accumulation over the domain's own samples, interpolation of the global model into them, and the detail noise evaluated for them, so the sprint 05 micro-spike must time all three | Drainage domain, drainage refinement | 05 |
<!-- derived-constraints:end -->

## Performance contract
- Demand comes from camera, physics, edits, shadows and explicit prefetch. Visibility alone is insufficient. Generate only selected LODs and dependency halos; suppress obsolete requests.
- Pure indexed randomness uses (seed, generator version, feature kind, stable owner ID, local index). Never advance a shared PRNG according to scheduling.
- Choose the patch level from visible error. The level alone then fixes which detail tiers the patch uses, through cut-offs set once from each tier's declared amplitude limit. Rank the work by visible error and show parent terrain meanwhile. Collision and digging always wait for full authoritative detail.
- Budget the whole view, not only each job, and include the domains and sub-basins it only partly covers. A 200 km radius has the area of 4 domains and 126 sub-basins but touches about 9 and 150.
- Refine what the camera faces first, then its surroundings in the background. With the tier cut-offs, a view 90° wide needs domains out to about 580 km and sub-basins out to about 145 km, or about 45 jobs. At the 500 ms limit per job that takes about 3 seconds with 8 jobs at once, or 1.5 seconds with 16. The full circle needs about 130 jobs. These figures assume flat land, a 1080-line screen and quads at most 8 pixels wide, so count the jobs per view in every trace, together with the implied time at the per-user cap.
- The refinement job is the per-view latency driver, and it runs on the request path rather than once at world creation. Its inner loops — flow routing and accumulation over about 27,000 and 52,000 samples with the deterministic kernel — are timed as a micro-spike in milestone 2, so that a WebAssembly decision is made from measurement rather than discovered in milestone 7.
- Never substitute invented detail for a refinement that is not ready; the terrain would visibly change when the real result arrived.
- Evaluate only requested channels: surface height, render material, collision density, mineral assay. Avoid ore queries for ordinary distant surface meshes.
- Generate regional feature descriptors lazily, bounded by conservative extents and queried through a spatial index. Batch samples per patch or brick; reuse context and typed-array buffers.
- The service keeps bounded memory and disk caches; the client keeps a bounded cache of validated products. All evict, and evicted data regenerates identically. Refined domains and sub-basins go in the disk cache, shared by every world on the same planet, because they are slow to compute and never affected by edits. Edits are not cache entries.
- Measure cold and warm patch latency p50/p95, per-frame CPU/GPU time, worker queue depth, bytes resident, cache hit rate, generation calls per visible patch, bytes sent, edit remesh latency and travel speed. Split latency into queue, generation, transfer and upload to the GPU.
- Time limits are targets, never inputs. Generation must not stop early or reduce detail because a machine is slow; it may only finish later.

## Data and API
PlanetDescriptor = {seed, generatorVersion, parameters}. The seed is a text string hashed as UTF-8. Normalization has exactly one owner and one call site: the core exports a pure function that rejects invalid Unicode (unpaired surrogates) and returns NFC bytes; the service calls it once when a world is created and stores the normalized bytes beside the original text. No generation path calls `String.prototype.normalize`, and the lint rule rejects it outside that one module, so differences between runtimes' Unicode versions cannot change an existing planet. generatorVersion pins the projection, numeric rules, hash algorithm and all generation stages. Within a version the seed and the named parameter profile (`release` or `dev`) alone determine the planet. planetId is a hash of the descriptor. snapshotHash is a hash of the generated global snapshot and must always be the same for a planetId.

**Stable identifiers**
- World: worldId, a unique ID for one saved world. Many worlds may share a planetId, because planetId depends only on the descriptor.
- Surface: (face, level, x, y), with canonical face and edge ownership.
- Event: (step, ordinal), with its crust ID and crust-frame geometry.
- Regional feature: (eventId, formationCell, kind, index). formationCell is the fixed-level cell, in the event's crust frame, where the feature's anchor formed. A feature split by a later rift therefore keeps one ID on both sides.
- Drainage domain: (domainId) from the global drainage graph.
- Sub-basin: (domainId, subBasin), numbered in a fixed order when the domain is refined.
- Cavity network: (domainId, subBasin, eventId, index). A natural network stays inside one sub-basin in the prototype, so its connections and water level are bounded.
- Fluid body: (worldId, revision of the edit that created it). Digging that opens a cavity holding fluid, or joins cavities, turns all the connected space into one body with one fluid level. The body lists its cavity networks and dug bricks. A later edit may extend it or replace several bodies with one.
- Edit revision: (epoch, sequence), compared by epoch first. The epoch rises whenever a world's home region changes, including after a disaster. The world revision is that of its latest edit.
- World head: one record per world with its current revision and latest editId. It is kept beside the edits and updated in the same transaction as each one. New sequence numbers come only from it.
- Product revision: the newest edit revision among the edited bricks, cavity networks and fluid bodies that a product reads, including its halo. A product that reads none is unedited and has no product revision.
- Edit: (worldId, editId). The client generates editId. Every edit also carries a schemaVersion, which the service validates and preserves in the log, checkpoints and exports.
- Underground brick: (level, i, j, k), signed integers in the planet-fixed Cartesian lattice. The prototype has one level; the field is reserved and fixed at 0.

Encode packed IDs as strings or BigInt. JS bitwise operations are 32-bit, and brick IDs at these sizes need about 60 bits, beyond the 53 a double holds exactly. World positions use doubles; rendering uses camera-relative floats.

**Geology API**
- sampleSurfaceBatch(points, channels, context): authoritative values
- sampleSurfaceLod(points, level, channels, context): band-limited values for rendering only; the level fixes the tiers and bands used
- sampleVolumeBatch(points, channels, context): includes solid material, cavity, fluid type and saturation
- heightBounds(cell): conservative minimum and maximum, available before the cell is generated and always the same for that cell
- queryFeatures(bounds, types, ageRange)
- requestPatch(id, channels, context)
- applyEdit(operation, context): returns the changed bricks, fluid levels and fluid bodies

These run in the shared core. Only the service's results are authoritative. The core knows nothing about worlds, users, edit IDs or revisions: the service supplies the relevant edited state in the context and does that bookkeeping itself.

**Service protocol**
- GET fetches immutable products by key. The request also names the world and, in a header, the minimum world revision the service must have. That minimum is not part of the key. Aborting a request cancels its interest; the job stops only when no request needs it. Identical requests share one job.
- The service keeps an edited-product index for each world: the product revision of every edited product, plus the edited bricks, around which the client widens its own culling bounds. It can be rebuilt from the revisions stored with edits, checkpoints and fluid levels. The client loads the index for its area, then receives changes through edit responses and the event stream. Inside a loaded area, a product that is not listed is unedited and uses the shared planet key. Outside one, the client loads the index first.
- If a requested key does not match the service's index, the service returns the current product revision instead of the product, and the client asks again. A stale index therefore costs a round trip but never shows wrong terrain.
- POST submits an edit as {worldId, editId, predecessor, operation}. It returns the outcome, new revision, index changes and the rebuilt meshes and collision data near the player. Other affected products are fetched normally.
- Each edit carries a client-generated ID. The service looks up (worldId, edit ID) before checking the predecessor; a known ID returns the recorded outcome and is not applied again. A client that changes an edit's predecessor after a lost connection keeps the same ID. Edits older than the retry window are not resent.
- If no answer arrives, or the proxy returns an error, the client resends the edit with the same ID. It keeps every unconfirmed edit in browser storage until the outcome arrives, so a sign-in redirect or a crash does not lose it.
- Continuous digging is sent in short batches, and several may be in flight. The predecessor is the current world revision for the first edit and the previous edit's ID after that. An edit applies only if its predecessor was applied and is still the world's latest edit. That suits one player; several would keep rejecting each other's edits, so multiplayer needs conflicts checked per brick and cavity network instead.
- Requests can arrive out of order. The service holds an early edit briefly, within a limit, until its predecessor arrives. If it does not arrive, the service returns a retryable "predecessor missing" answer, which is not recorded as an outcome.
- If an edit is rejected, every edit that follows it in the chain is rejected too. The client returns to the last confirmed state. Trying again after a recorded rejection is a new edit with a new ID.
- One long-lived event stream per page carries revision notices, job progress and validation hashes. Old events are never replayed. Every connection begins with the current world revision, the edited-product index for the client's area and job states, followed by live updates, and the client requests any validation hash it is still missing. Regions therefore need no shared event numbering.
- All three use the same HTTP/3 connection where available and work unchanged on fallback. Protocol code must not depend on which version is in use.
- Products use one canonical binary encoding: fixed field order, little-endian, no NaN or negative zero. The content hash is SHA-256 of those bytes before compression.
- The service checks each edit's size, position, reach and predecessor. It then takes the next sequence number from the world head and applies the edit; the client never decides the outcome.
- Every request is authorized against the signed-in user and the world it names, including delete. Knowing an ID never grants access. This check comes before any cache lookup on the service. The event stream closes when its session ends.
- Deleting a world leaves a tombstone that outlives the edit retry window. A tombstoned world answers like a world the user cannot access, still counts against the world cap until it is purged, and cannot be reopened by a resent edit or a stale client.
- World-scoped responses carry `Cache-Control: private, no-store`, because the browser's own cache is consulted before any request reaches the service and would otherwise be able to serve one user's product to another on the same browser profile. Planet-scoped, unedited products may be cached privately for longer.
- Limit queue length, request rate, concurrent jobs, world count, stored bytes and bytes sent per user. Generation is expensive, so anonymous requests never start it. Until release, only invited people can create an account, because anyone can open a GitHub or Discord one.
- A shared or CDN cache for unedited planets is a later option, not a prototype feature.
- Without sign-in configured, the service listens only on the local machine and refuses any other address.
- If the connection drops, the client keeps showing validated cached data, pauses edits and reconnects. It does not generate replacements.

**Region contract**
- A product request names the minimum world revision it needs. A region that has not received that revision waits briefly, then asks the home region; it never answers with older data as if it were current.
- Edits are forwarded to the home region, which alone assigns sequence numbers. It rebuilds the affected products and returns them with the edit response, avoiding a second long round trip. The forwarding region caches them.
- The nearby region tells the home region which area the player is in, so the home region can keep the surrounding bricks ready.
- A region serves a world only if it runs that world's generatorVersion and has passed its golden hashes.
- A region accepts edits only while it holds a write lease. Leases come from a small store with members in three locations, so a region that is cut off cannot renew its own. See research note 05.

**Cache keys**

| Product | Key |
|---|---|
| Not affected by edits | planetId, product type, ID, channels |
| Affected by edits | worldId, product type, ID, channels, product revision (epoch and sequence) |

Patch and brick IDs include their level, and a patch's level fixes its detail tiers. Nothing outside the key may change a product's bytes: not the camera, what has already been generated, or the order of requests.

Worlds with the same seed can share unedited terrain. They must never share edited products: two such worlds can reach the same edit revision with different edits. The two key types carry distinct prefixes so they cannot be confused.

Using the product revision rather than the world revision means a dig refreshes only what it changed. Edited products elsewhere keep their keys and stay cached.

## Milestones
Each milestone ends when its exit test passes.

The milestones are executed as the 26 sprints in [sprints/](sprints/README.md). Each sprint's *Acceptance* section carries the exit items of the milestone it belongs to, reworded but not weakened; an exit item that no sprint covers is a gap in the sprint plan, not a relaxation of the milestone.

1. **Tooling, service skeleton and numerics.** Initialize the Bun service with a worker pool, the shared core package, and the Vite/Three.js viewer. Add the HTTP product, edit and event-stream protocol, canonical encoding, content hashes, a fixed seed, stats overlay, end-to-end timing, repeatable camera paths and debug modes. Implement the deterministic math kernel and indexed random functions. Build a harness that runs the same core on every tested runtime and compares hashes. Record reference hardware.
   *Exit:* typecheck, build and tests pass; kernel hashes match on every tested runtime and processor; the lint rule rejects each forbidden operation by name, including the ones that look exact; the startup self-test also probes byte order and refuses to generate on a big-endian host; the kernel's speed is measured, and the WebAssembly kernel is chosen now if it is too slow.
2. **Partition, coordinate contract and simulation timing.** Implement QSC forward/inverse against a verified reference, six face quadtrees, stable IDs, face-neighbor orientation tables and the brick lattice. Visualize faces, IDs, neighbors and face diagonals. Compute slopes, normals and flow from 3D positions, never from raw face-coordinate derivatives, because QSC grid lines bend at face diagonals. Cell ownership is decided by one canonical computation from the 3D position with a documented tie-break, never by which face a query arrived from, so that the two sides of a shared edge agree bit for bit. Also time a throwaway global simulation at 60,000, 250,000 and 500,000 samples. It needs a realistic workload, not believable geology: plate motion, neighbor search, boundary tests, crust resampling, drainage ordering and erosion, with ocean-crust generation and plate rifting as often as the tectonics paper runs them. Its code is discarded. Separately, time the refinement inner loops — flow routing and accumulation over about 27,000 and 52,000 samples with the deterministic kernel — because that job runs on the request path and sets per-view latency.
   *Exit:* round-trip, cell-area, edge/corner ownership and neighbor tests pass; a smooth test surface shows no shading or slope crease across face diagonals or edges; estimated world-creation time, memory and snapshot size are recorded at 250,000 and 500,000 samples; the projected cost of one domain and one sub-basin refinement job is recorded. If 500,000 misses a limit, use 250,000 and keep the domain area, which leaves about 16 samples to outline each domain. If that also misses, choose WebAssembly or a shorter history. Decide now, because domains must be settled before the freeze.
3. **Vertical slice.** Before building breadth, run one small region end to end, in two parts so that geometry faults and hosting faults are found separately. The contracts freeze only after both pass.

   **3a. Local geology slice.** Run the service locally, without sign-in. Use a small hand-written snapshot: two plates that have moved, one old fault, one ore vein whose halves a rift has carried apart, one river, one drained cave with an entrance (uplift has raised the cave above the river), one flooded cavity near enough to reach from the cave by digging, and one tunnel crossing a cube-face edge. Include a small hand-written drainage graph with two adjacent domains, one of them coastal, each split into sub-basins, to test the tiers and IDs before they are frozen. Use a fixed LOD and simple streaming, and request patches on both sides of each tier cut-off. Save, clear all caches, restart the service and reload.
   *Exit:* product hashes match across all tested runtimes; a patch has the same hash whether it is generated with empty caches or after everything around it is refined; the reloaded tunnel is unchanged; a dig changes the keys of only the products that read the changed bricks or fluid levels; the two domains and their sub-basins join without visible artificial ridges and give the same result in any order; no seam shows at the shoreline, at the seaward edge of the coastal domain or where patches cross a tier cut-off; two separate service instances, one on x64 and one on ARM64, give identical hashes without sharing generated data; the fault is at its present-day position; the two halves of the vein match; the cave and flooded cavity come from the same deposit code; a tunnel that joins them gives both one fluid level; the numbers assigned to 3a are confirmed or revised.

   **3b. Hosted slice.** Run the same slice on an internet-hosted service, behind the proxy and with sign-in through Dex with GitHub and Discord. Admit only invited users, and apply the per-user caps from the first day. Test a real Discord login early, alongside 3a, because it does not depend on the geology.
   *Exit:* the hosted service reproduces the 3a hashes; traffic uses HTTP/3 and still works with UDP blocked; an idle event stream stays open, and edits sent after a pause succeed; nobody without an invitation can create an account or start generation; a second user cannot read or edit the world; two worlds with the same seed and edit revision but different edits never receive each other's products; a deleted world cannot be read, edited, exported, streamed, detected by ID, or resurrected by a replayed edit; linking a second login works with the strict session cookie; continuous digging with added delay and out-of-order arrival applies every edit once and in order; rejecting one edit also rejects those chained after it; stopping Dex leaves existing sessions working; every security checklist item in research note 04 that applies so far passes; the cost per user-hour is recorded; the numbers assigned to 3b are confirmed or revised.

   **Freeze.** Then freeze the projection, numeric, encoding, quantization, cache-key, ID, revision and edit-schema contracts. Build a practice generator bundle to prove the process, but do not release it, because milestones 5 to 9 still change the planet. All worlds stay disposable until the release in milestone 10.
4. **Demand-driven streaming.** The client traverses from six roots using conservative patch bounds, frustum/horizon tests and screen-space error, then requests what it needs. The service adds a priority queue, bounded concurrency, shared jobs, cancellation and rate limits. Refine what the camera faces before its surroundings, and apply the whole-view budget. The client adds the edited-product index, parent fallback, bounded prefetch based on speed and measured latency, LOD hysteresis and neighbor LOD restriction. Patches arrive with ready-made edge variants for joining a coarser neighbor, so the client only selects one. Each patch includes the bounds of its children, which the client needs for culling. Take heightBounds from the tiers the patch itself uses plus the maximum amplitude of every finer stage. Bounds therefore tighten as the level increases, but never because more data happens to have been generated. The client widens its own copy for edits, around the bricks listed in the edited-product index. Each detail stage must declare its amplitude limit and clamp to it.
   *Exit:* fast flyovers, horizon, near plane, face seams and camera-in-terrain traces show no missing terrain at the reference connection; randomized tests find no sample outside its bounds; a stale edited-product index never shows wrong terrain; the number of domain and sub-basin jobs per view is measured on the slice and projected to full scale, together with the implied time at the per-user cap; added delay, packet loss, blocked UDP, lost connections and expired sessions are handled without client generation and without an edit lost or duplicated in transit. Survival of a confirmed edit across a service crash or database loss is a milestone 9 item.
5. **Global tectonics with coarse erosion.** Run a deterministic coarse simulation on the service as a world-creation job. Represent plate motion, crust type and age, convergent/divergent/transform boundaries, uplift, subduction and rifting through explicit approximations. In each step also apply sea level, simple precipitation, coarse drainage, erosion and deposition, so basins fill with sediment from the same history that erodes the mountains. Record ordered events in crust coordinates, plate rotations per step, crust lineage, and temporary per-step elevations and rock uplift for every sample. Finish with present-day event positions and a global drainage graph divided into bounded domains of about 32 samples. Extend coastal domains over the shallow seabed, so that shorelines lie inside domains. Once domains exist, trace each outlet's crust backward through the lineage and store one river-level history per domain: the outlet's elevation at each step plus all rock uplift since, which is the height of that old river level in today's rock. This later sets cave levels. Start it when the crust formed or last rose above sea level. Then discard the per-step values.
   *Exit:* snapshotHash matches across tested runtimes and worker counts; crust area and eroded/deposited volume balance within a tolerance stated as a number in the numbers table; every drainage domain reaches the sea or a named closed basin; shorelines lie inside domains rather than on their edges, except in straits too narrow to allow it; every river-level history follows its crust through plate motion and starts at a valid time; in a test where a river cuts down exactly as fast as the rock rises, older levels come out progressively higher rather than all the same; plausibility metrics — hypsometry, land and ocean fraction, plate count and speeds, boundary classes, drainage density, closed-basin fraction, elevation by tectonic setting — are recorded against calibration targets stated in a decision record; a geological expert reviews the global model and the river-level histories before any cave generator is built on them; time and size limits are met.
6. **Lazy regional history.** Index events by present-day bounds and time. A region queries intersecting events; creates deterministic descriptors for basins, folds, faults, intrusions and stratigraphic sequences; and applies them in geological order. To create descriptors, carry the region back into each event's crust frame, generate the features of the formation cells it touches, then carry them forward and clip them to the crust that still holds them. Expand queries by maximum feature influence plus the largest accumulated fault or fold displacement. Large features use a separate global index.
   *Exit:* results do not depend on traversal order; strata and faults continue across cell and face boundaries; features on split crust appear correctly on both sides, with matching halves.
7. **Terrain and drainage refinement.** Refine in two steps. First refine a drainage domain to ~1.1 km, taking inflow points, inflow discharge and outlet from the global graph, and divide it into sub-basins along the divides found at that spacing. Then refine only the needed sub-basins to ~140 m, taking the same inputs from the domain result. Upstream domains are therefore never solved on demand, and the cost of each job is bounded. Derive each sub-basin's river-level history from its domain's. Derive the present water table from the refined rivers, sea level and ground surface. In coastal domains, continue the refinement across the shoreline to the seaward edge. Build open seabed from the global model plus directional noise, as described in research note 02. Add local detail with band-limited 3D noise that cannot reverse the refined river profile. The authoritative surface always uses all detail bands; render LODs drop bands to avoid aliasing.
   *Exit:* rivers flow downhill through sub-basin and domain boundaries to their outlet; those boundaries are not visible as artificial ridges; no seam shows at the shoreline or where coastal domains meet open seabed; the water table never rises above dry ground; collision height is identical at every camera distance; refinement latency is within budget for each job and for the whole view.
8. **Deposits: minerals, fluids and caves.** Evaluate stratigraphic coordinates and event transforms; overlay cross-cutting intrusions and faults in age order. Surface materials come from sampling the volume at the eroded surface, so outcrops match what digging reveals. Form solution-cave levels from the river-level histories with the seeded substeps in research note 02, and drop any level above today's ground. Generate every deposit from one descriptor: host rock, shape, storage type (solid, pore or cavity) and an ordered fill history. A cavity whose fluid has drained is a cave; one below the water table remains flooded; one partly drained contains a lake. Draining pore fluid changes saturation but leaves the rock in place. Generate natural bricks where cavities are near the viewer or open at the surface, and clip the heightfield at entrances. Compute assays only when requested, with defined units and normalization.
   *Exit:* the scenarios in research note 02 pass, including seam crossings; substeps match the stored river levels at both ends of each step and move every domain in a river basin by the same fraction at the same time; where rock has risen, older cave levels stand dry above the river; lowering the water table in a test turns a flooded cavity into a cave of exactly the same shape; no cavity is filled and drained at once; roofs too thin for their span become collapse features. A second expert review covers caves, fluids and deposits, and no claim of validated geology is made without both reviews on record.
9. **Digging and persistence.** Extend the slice to full use. Undisturbed solid ground uses heightfields; bricks appear around excavations and caves, sampled from the authoritative surface and volume. Clip the heightfield where bricks take over and stitch the opening. Rebuild neighboring bricks with halos. When digging opens a cavity that holds fluid, or joins cavities, the service treats all the connected space, natural and dug, as one fluid body with one resting level. If any part connects to the water table, that is the level. Otherwise the body keeps its volume, but never stands higher than its lowest opening to the surface. Store the level once for the whole body as part of the edit result, and refresh every brick it touches; do not simulate flow. Record a home region for each world. Persist ordered edits transactionally there: update the world head in the same transaction, and wait for the second database copy before confirming. Compact edits into brick checkpoints. Keep unconfirmed edits in browser storage. Include world export and import.
   *Exit:* digging across patch, brick and face edges survives service restart and full cache eviction unchanged; interrupted saves recover; stopping the main database in the middle of a dig loses no confirmed edit and applies none twice; a retried edit applies once and returns its original outcome, including after compaction and with a changed predecessor; an unconfirmed edit survives a sign-in redirect and a browser restart; a world whose edits have all been compacted and whose retry records have expired reopens and continues its numbering; a dig leaves distant edited products cached; draining a sealed cavity by tunnel leaves a persistent cave; joining a flooded cavity to a dry cave gives both one fluid level; compacted and replayed results match bit for bit; after a simulated change of epoch, no checkpoint hides a new edit or restores a lost one; a tombstone outlives the edit retry window, so a resent edit cannot reopen a deleted world; load time for a heavily dug area does not grow with total edit count.
10. **Optimization, client generation trial and release.** Run cold, warm, high-altitude, surface travel, rapid rotation, cave and excavation traces. Profile before optimizing the service. Then test client generation for one product type at a time, starting with the candidate that research note 03's input-size table favours rather than with patch meshing by default, and enable only types that satisfy all three conditions. GPU compute may be used for presentation only. Once the exit test passes, build the first permanent generator bundle. From then on worlds are kept, and accounts can open beyond invited users.
    *Exit:* every number in the provisional table, as revised, is met on the reference setup; all earlier exit tests pass; queues and per-user limits hold under load; the whole security checklist in research note 04 passes; backups are restored in a trial; deliberately corrupted client results are caught and replaced; the prototype works fully with client generation disabled.
11. **Multi-region expansion.** Add a second region on a different continent, then more as players need them. Set up the write-lease store first, with members in three locations. Route players to a nearby healthy region under one hostname. Copy global snapshots between regions and check snapshotHash; replicate edits from each home region; copy sessions to every region. Add a supervised way to move a world's home region. Roll out new generator versions to every region before any new world may use them.
    *Exit:* unedited products requested from every region have identical hashes; edits made while connected to a distant region appear in order and are never duplicated or lost in normal operation; losing one region leaves planets viewable elsewhere to players already signed in, even if it hosted the primary database; losing a home region pauses edits, and recovery never leaves two regions accepting them, even if the lost region is only cut off and still running; after a simulated disaster, lost edits stay within the stated limits, the player is told, and no cached product shows a lost edit; a region with a deliberately altered generator is detected and removed from service.

## Determinism and persistence
**Guarantee.** The same descriptor gives the same bytes regardless of machine, engine, worker count, request order or cache state. The same descriptor plus the same ordered edits gives the same edited world. A different generatorVersion may give a different planet for the same seed.

**Numeric policy.** One allowlist, enforced by the lint rule, and one explanatory blacklist. The rule is an allowlist of `Math` members: generation code may use only `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul`, `Math.fround` and the exactly specified constants `E`, `LN2`, `LN10`, `LOG2E`, `LOG10E`, `PI`, `SQRT1_2`, `SQRT2`, and it fails on every other `Math` member. That is what makes the policy fail closed: a member added by a later ECMAScript edition is rejected until someone deliberately allows it and re-runs the cross-runtime harness. The lint self-test enumerates `Math`'s own properties at test time, so a new member cannot arrive unnoticed. The named list below exists to explain the mistakes people actually make, not to define the boundary.

- *Allowed:* `+`, `-`, `*`, `/`, `%`, comparisons, `Math.sqrt`, `Math.floor`, `Math.abs`, `Math.imul`, `Math.fround`, the constants above, and integer operations with defined overflow. Project-owned sine, cosine, tangent, arctangent, exponential, power, logarithm, cube root and length are built from these.
- *Forbidden by name, as explanation:* `Math.sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `exp`, `log`, `pow`, `**`, `cbrt`, `hypot`, `sinh`, `cosh`, `tanh`, `random`; and also `round`, `trunc`, `ceil`, `sign`, `min`, `max`, `clz32`, which are exact but are not on the allowed list and have order-dependent `-0`/`+0` and NaN behaviour in the cases of `min` and `max`. Use `floor`-based equivalents. The allowlist rejects the same way the members this list does not name: `log2`, `log10`, `expm1`, `log1p`, `asinh`, `acosh`, `atanh`, `f16round`, `sumPrecise`.
- *Forbidden as sources of order or environment:* `for…in`; `Object.keys`, `values` and `entries` iterated without a subsequent sort by a total key; `Map` and `Set` iterated in insertion order; `Array.prototype.sort` without a comparator; `String.prototype.normalize` outside the single seed module; `localeCompare` and `toLocaleString`; the clock, `performance`, environment variables, core count and available memory. Iteration order in generation code must be a pure function of the data, because a worker pool makes insertion order scheduling-dependent.
- *Canonical zeros and non-finite values:* kernel functions return `+0`, never `-0`, and the canonical encoder independently rejects NaN and negative zero. Both are covered by kernel vectors that include `-0`, `+0`, denormals, `±Infinity`, NaN and extreme arguments.
- *`Math.sqrt`:* allowed on the strength of a spec citation plus the cross-runtime hash harness, not on assumption; the clause is recorded in `docs/contracts/numerics.md` and the engines verified by hash are listed with the vectors.
- *Byte order:* all hashed byte views are little-endian by construction. The startup self-test probes byte order and refuses to generate on a big-endian host.

Run reductions in fixed order and sort with complete numeric tie-breaks, never locale-based comparison. WebAssembly is allowed without relaxed SIMD. Native code is allowed only with fused multiply-add and fast-math disabled and all hashes matching.

**One reference implementation.** Service and client import the same core source. A port to WebAssembly or native code for speed must reproduce every golden hash and replace the TypeScript stage in both places, not coexist as a variant.

**Frozen generator bundles.** src/core is the next version under development. Releasing a generatorVersion builds it into a self-contained bundle, including the math kernel and all helpers, and records the bundle's hash and golden hashes. The service, and any approved client generation, load the bundle named by the world's generatorVersion. Bundles are never rebuilt or edited, so a change to shared code cannot alter an old planet. A fix that changes output is a new version.

**Startup self-test.** Each runtime hashes a short set of kernel vectors and probes byte order before generating. One that fails may display service data but must not generate.

**Persist durably:** users, linked logins, invitations, world records (worldId, owner, planet descriptor and parameter profile, home region, epoch, and the last surviving sequence of each earlier epoch), world tombstones, world heads, global snapshot and event log, ordered edits with their schemaVersion, edit retry records, brick checkpoints, changed fluid levels, fluid bodies and edit schema. Backups must include all of these except the snapshot, which is optional: without ownership records, restored worlds would belong to nobody. The snapshot can be regenerated from the descriptor, but is kept because it is slow to rebuild; compare snapshotHash whenever it is rebuilt. Sessions are stored but may be lost; users then sign in again. Everything else is a cache.

**Edit compaction.** When a brick exceeds a set number of operations, write its final density and material as a checkpoint with the full (epoch, sequence) of the last edit included, then remove the operations it covers in the same transaction. Density and material are quantized after every operation, by a rule frozen with the encoding contract, so a checkpointed brick and a fully replayed one are identical bit for bit by construction rather than by coincidence. Changed fluid levels are saved separately, one record per cavity network or fluid body, also with the full revision. Compaction never removes the world head, so a world's revision is known even when every edit has been compacted away. Copy world heads, edits, checkpoints and fluid levels to other regions as one stream in transaction order, so a checkpoint never arrives before the edits it contains. An operation spanning several bricks is dropped only when all of them are checkpointed.

**Edit retry records.** In the same transaction as each edit, save its worldId, edit ID, outcome and revision. Keep these records for the full retry window, separately from the edit log, so compaction does not remove them. They do not contain meshes, which can be rebuilt.

**Version changes.** A saved world keeps the generator version it was created with. From milestone 10 on, every release must include each generator version that a saved world uses. The prototype offers no migration: checkpoints protect edited bricks, but the unedited ground beside them would still change. Never silently change algorithms for saved worlds.

**What crosses regions.** Users, linked logins, world records, descriptors, world heads, edits, edit retry records, checkpoints, changed fluid levels and fluid bodies must be replicated because they cannot be regenerated. Sessions are copied so that players can keep viewing if the primary database is lost. Snapshots are copied to save time. Patches, bricks and features are never copied; each region generates its own.

**Tests.** Maintain golden hashes for all tested runtimes, on both x64 and ARM64. Test randomized request order, worker counts and eviction, including the same product generated with empty caches and with its surroundings already refined. Test that results do not depend on collection insertion order, not only on input order. Compare a random sample of products across runtimes in continuous integration, and across regions in production.

## Main risks
| Risk | Early check | Fallback |
|---|---|---|
| Global simulation too slow in TypeScript | Throwaway timing at 60,000, 250,000 and 500,000 samples in milestone 2; real 60,000-sample run at the start of milestone 5 | Before the freeze: 250,000 samples, then a WebAssembly core. After it: WebAssembly core |
| A refinement job is too slow in TypeScript, so the whole-view target fails on the request path | Micro-spike over about 27,000 and 52,000 samples with the deterministic kernel in milestone 2 | Before the freeze: WebAssembly core, or larger domains and sub-basins. After it: WebAssembly core |
| The geology is self-consistent but implausible, which no determinism, balance or seam test can detect | Plausibility metrics against stated calibration targets in milestone 5, and a first expert review before any cave generator is built | Retune and record a new version; if the river-level model is rejected, use only the most recent part of the history |
| Rigid plate motion misplaces events in deformed collision zones | Two-plate slice, then a collision test | Store final displaced position with each event |
| Domains or sub-basins leave visible ridges | Two adjacent domains with sub-basins in the slice | Refine overlapping neighbors and blend away from river crossings |
| Two drainage steps make a first visit slow | Time both steps in the slice | Prefetch the domain step early; adjust domain and sub-basin sizes before the ID freeze |
| A high-altitude view needs more refinement jobs than the service can finish | Jobs per view in the slice and milestone 4 | Before the freeze: start tiers at a finer patch level. After it: raise the visible-error limit for distant terrain; prefetch along the route; add workers |
| Traced river-level histories give implausible cave levels, because older rivers may have used other outlets | Compare several traced histories in milestone 5 | Use only the most recent part of the history |
| Uplift varies across a domain, so cave levels are wrong where it changes quickly | Compare uplift across each domain's samples in milestone 5 | Store extra histories for domains with uneven uplift |
| Noise on open seabed looks different from the refined coast | Coastal domain in the slice | Blend over a wider strip |
| Old generator versions become costly to keep | Run every supported version's golden hashes in each release | Limit how often generatorVersion changes; design a migration later that also covers neighboring ground |
| Own math functions too slow | Kernel benchmark in milestone 1 | WebAssembly kernel; cache coordinate grids |
| Service round trips make fast travel or digging feel slow | Added-delay traces in the slice and milestone 4 | Prefetch further, send coarser data first, then trial client generation |
| Bun's experimental HTTP/3 has faults | Not used in hosting | The proxy speaks HTTP/3; Bun receives HTTP/1.1 |
| Generation cost is abused or simply exceeds hosting budget | Cost per active user-hour, per idle hour and per world creation in the slice, each against its ceiling in the numbers table | Turn the per-user egress budget first, then the refinement and world caps; share caches of unedited planets |
| Copying to other regions falls behind, so a disaster would lose more than seconds of edits | Alert on copy delay; failover drill before milestone 11 release | Pause editing for affected worlds until copying catches up |
| Discord's sign-in responses do not suit Dex's generic connector | Real Discord sign-in early, alongside milestone 3a | Dex's generic OAuth 2 connector, or a small connector contributed to Dex |
| Dex or its database fails | Stop Dex during milestone 3b | Existing sessions continue; only new sign-ins fail |
| An engine breaks bitwise matching | Hash harness in milestone 1 | WebAssembly core used by both service and client |
| Cave networks look random or disconnected | One solution cave and one lava tube at the start of milestone 8 | Fewer, hand-designed network patterns varied by seed |
| Heightfield-to-brick joins crack | Tunnel mouth and cave entrance in the slice | Convert a wider ring of ground to bricks |
| A browser cache serves one user's product to another on a shared browser profile | Cross-user warm-cache test in milestone 3b | `Cache-Control: private, no-store` on every world-scoped response |
| A `dev`-profile world is mistaken for a release world | The profile is part of the descriptor and of planetId; the service labels dev worlds and refuses to export or share them | Delete the world; nothing else is affected, because a dev profile is a separate planet |
| The `dev` profile's coarser spacing changes amplitude limits, tier cut-off levels and sub-basins per domain, so a figure measured on a `dev` world is read as a `release` figure | The profiles table in `docs/numbers.md`; cut-offs derived per profile in sprints 07 and 14; the sprint 12 jobs-per-view report states the parameters its projection assumes | State the profile on every measurement; re-measure the budget rows on `release` before the freeze |
| Browser storage evicts unconfirmed edits, the one thing client storage is not allowed to lose | Request persistent storage and test eviction behaviour in each browser; measure queue depth against the dig rate at the 8-edit cap | Refuse to start a dig when the queue cannot be persisted, and warn the player; shorten the retry window for edits still unconfirmed |

## Suggested project layout
```
src/core/{math,random,encoding,partition,tectonics,drainage,geology,deposits}/
src/core/terrain/{surface,volume,edits,meshing}/
generators/<generatorVersion>/        # frozen bundles with hashes; never edited
src/protocol/
src/service/{http,auth,limits,jobs,cache,persistence,edits,workers,metrics,regions,generators}/
src/client/{selection,requests,cache,edits,generation-trial}/
src/client/generators/                # bundle loader; harness and trial only, never the viewer
src/viewer/
deploy/{proxy,dex,database,regions}/
tools/{lint,contracts,generators,numbers}/
docs/{contracts,decisions,measurements,reviews,runbooks}/
docs/{numbers.md,verify-before-implementing.md,reference-hardware.md,security-checklist.md,cost-per-user-hour.md,regions.md,risks.md}
tests/{numerics,cross-runtime,partition,determinism,service,auth,regions,streaming,geology,drainage,deposits,persistence,contracts,terrain,traces,load,client-generation}/
tests/fixtures/slice/
research/
SOURCES.md                            # reference versus port candidate, with licence status
```

The layout is indicative; each sprint's deliverables are authoritative, and `docs/risks.md` appears when Main risks moves out of this document at the contract freeze.

src/core has no dependency on Bun, browser or network APIs. `src/client/generation-trial` is the only client code allowed to call its generation functions for a product the viewer draws, and nothing may do so before the milestone 10 release. `src/client/generators` may load a bundle and run the startup self-test, but only for the cross-runtime harness and the trial; an import-graph test fails if the viewer, selection, cache, request or edit-queue code imports either directory.
