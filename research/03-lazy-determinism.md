# Lazy generation and determinism

## Service and client roles
The service owns generation, edits and saved state. The client chooses what it needs, requests it, draws it and keeps a cache of validated products.

Client generation is an optimization with a strict test, stated in BUILD_PLAN.md. Points that affect the design:

- The service must compute the product itself to validate it. Checking only a few samples would miss local errors, and trusting a client hash proves nothing.
- The benefit is showing a result before the service's answer arrives, plus sending a 32-byte hash instead of the data. Results are therefore drawn as soon as they are ready and replaced if validation fails.
- Compare complete times: client input download plus generation, against service queue, generation and transfer. A cached service product will often win.
- Score candidates before trying them. The service generates every product anyway to validate it, so the only possible wins are latency and bandwidth; a candidate whose inputs are large next to its output loses by construction, because condition 2 measures p95 including the input download.

| Candidate product | Inputs the client must fetch | Input size next to output | Verdict |
|---|---|---|---|
| Patch mesh from samples the client already holds | Height and material samples for the patch — an open design question: whether the service sends samples for any other reason | Small: samples are a fraction of a mesh with normals and edge variants | Try first, and only for patches whose tiers the client already holds |
| Patch mesh at a level that reads a refined domain or sub-basin | The refined domain or sub-basin, plus the samples | Large: the refinement is the expensive part, and it is the input this note calls a poor candidate | Measure input size before trying; a patch from level 6 or 8 needs data the client does not have |
| Brick mesh from samples already held | Voxel samples for the brick and its halo | Small | Try after patch meshing |
| Surface or volume samples for a patch | The refinement results behind them | Large | Poor candidate |
| Refinement jobs themselves | The global snapshot, and the domain's inlets and outlet | Very large, and the service must run them to validate | Never |

Sprint 24 starts with whichever row this table favours, not with patch meshing by default, and records the input and output sizes with every measurement.

## Request execution
Build a dependency DAG on the service: client requests and edits → global snapshot → regional features, refined drainage domain and needed sub-basins → selected surface samples or underground bricks → mesh/collision. Cull with conservative bounds, then deduplicate requests by stable key. Prioritize visible screen error, interaction distance and deadlines. A patch's level decides whether it needs a refined domain or sub-basin. Refine what the camera faces first, and budget the total for the view as well as each job. Keep the parent render representation while children load. Compute halos only where needed for normals, meshing and shared feature influence. Cancel stale jobs using revision tokens, but do not discard edits. Run service generation in a worker pool, separate from the thread that answers requests. Any client generation runs in a Web Worker.

For feature discovery, seed descriptors by event, formation cell and feature kind. The formation cell is where the feature formed, in the event's crust frame, so both sides of a later rift find the same feature. Carry the target back into that frame, query every formation cell that could intersect it after expanding by the maximum influence radius plus maximum accumulated displacement, then carry the results forward. Route larger features through an explicit global index. A spatial hash, R-tree or BVH can be selected after measuring feature distribution. Stable IDs and ordering ensure that crossing a boundary or requesting regions in a different order cannot change a deposit.

## Bounds before generation
Culling needs height limits for terrain that does not exist yet, so each patch carries the limits of its children. Start from the range, over each child and its neighbors, of the tiers the patch itself uses, then add the declared maximum amplitude of every finer stage. Every stage clamps to its declared limit, so the bound holds by construction, and bounds tighten as the level increases.

Never tighten a bound because more detailed data happens to be ready. The same patch would then have different bytes in different regions, or after a cache was cleared, and the audits in [05-distribution.md](05-distribution.md) would report healthy regions as faulty. Edits do not change a patch's bounds either: the client widens its own copy around the bricks listed in the edited-product index. Loose bounds cost extra patches; bounds that are too tight remove visible terrain.

## Authoritative and render sampling
The authoritative surface is a function of position with every detail band included. It has no LOD parameter. Collision, digging, assays and saves use it.

Render LODs drop detail bands finer than their mesh, and coarse levels skip whole tiers at the cut-offs set in BUILD_PLAN.md. Near the player, the finest LOD samples the authoritative function, so visible and physical ground agree to within mesh interpolation. Distant physics must request authoritative samples rather than reuse a render mesh.

## Reproducibility contract
The same seed must give the same bytes wherever generation runs. This holds within a generatorVersion, which fixes the default parameters, projection, numeric rules, hash algorithm, integer overflow, input quantization, stable sorting and tie-breaks, and event ordering.

The allowed operations are listed once, under "Numeric policy" in [BUILD_PLAN.md](../BUILD_PLAN.md), as two lists: what generation code may use, and the operations forbidden by name. The second list exists because a whitelist reads as exhaustive while implementers still reach for `Math.max`. This table explains the cases:

| Operation in JavaScript | Authoritative use |
|---|---|
| sin, cos, tan, atan2, exp, log, pow, **, cbrt, hypot, sinh, cosh, tanh | Not allowed; the specification permits engine-dependent approximations |
| round, trunc, ceil, sign, min, max, clz32 | Not allowed, although exact: they are not on the allowed list, and `min`/`max` have order-dependent `-0`/`+0` and NaN behaviour. Use `floor`-based equivalents |
| Math.random | Not allowed |
| Parallel reductions in completion order | Not allowed; combine in fixed index order |
| Iteration in insertion or enumeration order (`for…in`, `Object.keys`, `Map`, `Set`) | Not allowed without a subsequent total-order sort; a worker pool makes insertion order scheduling-dependent, which is the same bug as a shared PRNG |
| `String.prototype.normalize` | Only in the single seed module, called once at world creation; NFC depends on the runtime's Unicode version |
| Negative zero | Kernel functions return `+0`; the canonical encoder independently rejects NaN and `-0` |
| Byte order | All hashed byte views are little-endian; the startup self-test probes it and refuses to generate otherwise |
| WebAssembly without relaxed SIMD | Allowed, with NaN bit patterns normalized |
| Native code | Allowed only without fused multiply-add or fast-math, and with matching hashes |
| Locale-based sorting, clocks, core count, memory size | Not allowed |
| GPU compute | Presentation only |

`Math.sqrt` is allowed on the strength of a specification clause plus the cross-runtime hash harness, not on assumption: the clause is recorded in the numeric contract and the engines verified by hash are listed with the vectors. "Only since ES2025" is the note's reading of the specification history and should be re-checked against the current text before the golden tests are designed around it.

**Engine check.** The same script, [engine-check.ts](../tests/cross-runtime/engine-check.ts), was run on x64 with one million inputs per function. It compared Bun 1.5 (JavaScriptCore, the engine in Safari) with Node 22 (V8, the engine in Chrome), and was later repeated with Bun 1.5.0 and Node 24.22.3:

| Operation | Node 22 and Bun 1.5 | Node 24.22.3 and Bun 1.5.0 |
|---|---|---|
| Arithmetic with Math.sqrt | Identical | Identical |
| A sine written from allowed operations | Identical | Identical |
| Math.pow | Differed | Identical |
| Math.sin, cos, tan, atan, atan2, exp, log, sinh, cbrt, hypot | Each differed for at least one input | Each differed for at least one input |

Math.pow stays forbidden: agreement between one pair of versions is not a guarantee. Record exact runtime versions with every run.

The script was then widened to the rest of the allowed set — `Math.fround`, `Math.imul`, `Math.floor`, `Math.abs`, `%` with positive and negative divisors, and signed zero from `a * 0` — and to extreme arguments (zeros, denormals, `±Infinity`, NaN, `±Number.MAX_VALUE`, `1e21`, `1e-21`). On 2026-12-23, Node 24.22.3 and Bun 1.5.0 on x64 agreed on every one of those, over both the finite and the extreme inputs, including the number of NaN results. NaN results are mapped to a sentinel before hashing and counted instead, because NaN bit patterns are outside the hashed contract — the canonical encoder rejects NaN — while a change in how often NaN appears still shows in the count.

A Bun service and a Chrome client would therefore disagree if generation used the built-in functions. The test did not cover Firefox or ARM64; milestone 1 must.

Background on which Math functions are exact: https://dev.to/stdlib/whose-maths-is-it-knc. Confirm against the ECMAScript specification when implementing.

Write the needed sine, cosine, arctangent, exponential and logarithm functions from allowed operations. They need stated accuracy and unchanging output, not perfect rounding. Any change to them is a new generatorVersion.

Evicted data is regenerated under existing tunnels, and a service may move to different hardware. Storing only the global snapshot would not be enough: every generation function must follow these rules.

JS bitwise arithmetic is 32-bit; use BigInt or multiword keys where required. Per-domain counter/index random values avoid shared mutable PRNG state. Maintain golden sample vectors and order, worker-count and eviction tests.

## Cache versus durable state
Durable state, held by the service, is users, linked logins, invitations, world records, world tombstones, world heads, the planet descriptor and its parameter profile, the global snapshot, edits with their schemaVersion, edit retry records, brick checkpoints, changed fluid levels and fluid bodies. Features, refined domains and sub-basins, meshes and unedited bricks are caches, keyed as defined in BUILD_PLAN.md. Unedited products are keyed by planet and can be shared by worlds with the same seed. Edited products are keyed by world and product revision: the newest revision among the edited bricks, cavity networks and fluid bodies they read. The world is included because two worlds can reach the same revision with different edits. The world's latest revision is not used, because every dig would then invalidate every edited product. The client learns product revisions from the edited-product index described in BUILD_PLAN.md. Memory and disk budgets and eviction must be explicit; a cache retained forever grows without bound. Nothing needs invalidating: an unedited product never changes, and an edit gives a new key to every product that reads what it changed, including through its halo. Track hit rate, generated samples, wasted cancelled work and bytes per traveled kilometer.

A tombstone is durable state and must be replicated like a world record: a deleted world has to stay deleted in every region, and a tombstone has to outlive the edit retry window so that a resent edit cannot reopen it. Every edit carries a schemaVersion, because durable edits outlive service code even though generator bundles are frozen.

## Edit log and checkpoints
Edits are ordered because digging and filling the same place do not commute. Give each operation a revision of (epoch, sequence) and a list of affected bricks.

Replaying the whole log makes heavily dug areas slower over time. After a set number of operations, store the brick's resulting density and material as a checkpoint with the full (epoch, sequence) of the last edit included. Loading reads the checkpoint and replays only later operations, comparing epoch first. A sequence number alone is unsafe: after a disaster, new edits reuse old numbers, and a checkpoint at 103 would hide new edits 101 to 103. Write the checkpoint and trim the log in one transaction, and keep an operation until every affected brick has checkpointed past it. Quantize density before both storing and replaying so the two paths agree. A fluid level changed by digging belongs to the whole cavity network, or to the whole fluid body if digging has connected spaces. Save it once there, with its full revision, rather than in each brick.

Copy world heads, edits, checkpoints and fluid levels between regions in transaction order. Otherwise a checkpoint could arrive before the edits it contains and bring back edits that recovery declared lost.

Compaction must not remove the record that an edit was applied. Save each edit's ID, outcome and revision in the same transaction as the edit, and keep these records for the retry window set in BUILD_PLAN.md. Look up the ID before checking the predecessor. Otherwise a successful edit whose response was lost could be reported as rejected, or applied twice if the client resubmits it with a newer predecessor.

**World head.** Compaction deletes edits and retry records expire, so a world left alone for a month may hold checkpoints but no edits at all. Its current revision therefore needs its own record. Keep one world head per world, beside the edits, with the current revision and the latest edit ID. Update it in the same transaction as each edit, take new sequence numbers only from it, and compare checkpoints with it during recovery.

Do not work out the revision from the newest edit, or from the highest number found in any record. In 20,000 simulated healthy worlds, a recovery check against the newest edit refused 2% to 7% of them, depending on whether it also read retry records. A check against the highest number accepted all 13,013 worlds damaged by a checkpoint copied ahead of its edits. The world head refused no healthy world and caught every damaged one.

**Edits in flight.** If each edit had to wait for the previous answer, digging would be limited to one edit per round trip. Instead, each edit names the edit before it, so several can be sent without guessing revisions. Separate HTTP requests can arrive in any order, so the service holds early arrivals briefly. Rejecting an edit rejects those chained after it, because they were made against ground that never existed. One chain for the whole world suits a single player. With several, each player's dig would reject the edits the others had in flight, so multiplayer needs conflicts checked per brick and cavity network instead.

A checkpointed brick no longer depends on its generator, but neighboring unedited ground still does. Checkpoints alone are therefore not a complete migration path, so from the milestone 10 release on, every generator version used by a saved world is kept, as a frozen bundle that later changes to shared code cannot affect.

## Implementation notes
Bun runs the service, build tooling and tests, with built-in HTTP, workers and PostgreSQL and SQLite clients. Use PostgreSQL for hosted durable data and SQLite for local development: https://bun.com/docs/runtime/bun-apis.md. Vite builds the client. The shared core avoids runtime-specific APIs so that the cross-runtime harness, and any approved client generation, use exactly the service's code.

Client storage is a cache and may be cleared at any time without losing work, with one exception: edits the service has not confirmed. Keep those in IndexedDB, by user and world, from before they are sent until their outcome arrives, because a sign-in redirect unloads the page and a crash clears its memory. Send them only for the user who made them, discard any older than the retry window, and warn before sign-out if any remain.

Keep service backups, including users, logins and world records, or world exports, because the service holds the only durable copy of confirmed work.
