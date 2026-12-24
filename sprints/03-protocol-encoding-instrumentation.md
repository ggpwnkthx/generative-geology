# Sprint 03 — Protocol, canonical encoding and instrumentation

**Milestone:** 1 · **Depends on:** 01, 02 · **Unblocks:** 06, 08 · **Status:** complete, closed 2026-12-24

## Goal

A product can be requested over HTTP, encoded canonically, hashed, drawn in the viewer and timed — with the measurement split into queue, generation, transfer and upload.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Canonical encoding | `src/core/encoding/` | Fixed field order, little-endian, no NaN and no negative zero; encoder rejects both; decoder round-trips every product type |
| Content hash | `src/core/encoding/hash.ts` | SHA-256 over the canonical bytes before compression; identical bytes give identical hashes on every runtime |
| Parameter profiles | `src/core/parameters.ts`, `src/protocol/` | Two named sets, `release` and `dev`, in the same bundle; the profile is part of the descriptor and therefore of planetId; the service labels a `dev` world and refuses to export or share it |
| Protocol schemas | `src/protocol/` | Typed request and response shapes for product GET, edit POST and the event stream, with a protocol version field and an edit `schemaVersion`, shared by service and client |
| Product endpoint | `src/service/http/products.ts` | `GET` by key; names the world; carries the minimum world revision in a header that is not part of the key; aborting cancels interest; identical requests share one job |
| Edit endpoint | `src/service/http/edits.ts` | `POST` of `{worldId, editId, predecessor, schemaVersion, operation}`; returns outcome, new revision, index changes and rebuilt products near the player |
| Revisions v0 | `src/service/edits/` | In-memory world head, product revision (newest revision among the edited bricks, cavity networks and fluid bodies a product reads, including its halo), and edited-product index, using the final `(epoch, sequence)` key algebra with no durability; sprint 20 and 21 replace the store, not the semantics |
| Edit dedupe v0 | `src/service/edits/` | The service looks up `(worldId, editId)` before checking the predecessor; a known ID returns the recorded outcome and is not applied again; an early arrival is held briefly, and a missing predecessor returns a retryable answer that is not recorded as an outcome |
| Event stream | `src/service/http/events.ts` | One long-lived stream per page; begins with current world revision, edited-product index for the client's area and job states, then live updates; keep-alive message; old events never replayed |
| Client request layer | `src/client/requests/` | Speaks the same protocol with no dependence on which HTTP version carries it |
| Timing instrumentation | `src/service/http/timing.ts`, `src/client/requests/timing.ts` | Every product fetch is split into queue, generation, transfer and GPU upload |
| Stats overlay | `src/viewer/overlay/` | Shows cold and warm patch latency p50/p95, per-frame CPU and GPU time, worker queue depth, bytes resident, cache hit rate, generation calls per visible patch and bytes sent |
| Repeatable camera paths | `tests/fixtures/camera-paths/` | Named paths (flyover, horizon, near plane, face seam, camera in terrain, surface travel, rapid rotation) replay identically from a clean start |
| Debug modes | `src/viewer/debug/` | Toggles for faces, IDs, neighbors, face diagonals, tiers, bounds and cache state; available only on loopback or to a signed-in developer |

## Acceptance

- Encoding round-trips and rejects NaN and negative zero; hashes are stable across runtimes.
- A product can be requested, hashed and drawn end to end, and its hash matches the service's.
- A retried edit with a known ID returns the recorded outcome and is not applied twice; an edit whose predecessor never arrives gets a retryable answer and no recorded outcome.
- A dig gives new keys only to the products that read the changed bricks or fluid levels, using the revisions v0 index.
- A `dev` world and a `release` world with the same seed have different planetIds and are never compared.
- The overlay reports the latency split, and a camera path replays to the same positions every run.
- The protocol layer behaves identically over HTTP/1.1 with and without the event stream open. Equivalence across HTTP versions is tested where an HTTP/2 and HTTP/3 hop exists, in sprints 08 and 09, and must not change any protocol code.

## Completion record

Closed on 2026-12-24 in thirteen commits, `625a306` to `8762054`, on `main`: eight for the sprint
itself (`625a306` to `11079c9`) and five for what the browser showed once the viewer was driven for
real (`d06a87e` to `8762054`). The closing run is [CI run
51614534834](https://github.com/ggpwnkthx/generative-geology/actions/runs/51614534834): 15 jobs
green, including `workspace (x64)` and `workspace (arm64)`, each running a frozen install,
typecheck, lint, the numbers check, build, 440 tests and `bun run demo`. `cross-runtime browser
(safari)` is skipped on push by design; the run that produced the Safari leg is [CI run
51617510020](https://github.com/ggpwnkthx/generative-geology/actions/runs/51617510020), in which all
16 jobs are green and all four rows — `seed-normalize`, `kernel-vectors`, `selftest` and the new
`encoding-vectors` — agree across eight reports. The same gates, plus `bun run demo:02` and
`bun run demo:03`, pass from a fresh clone of `8762054`.

### Deliverables

| Artifact | Evidence |
|---|---|
| Canonical encoding | `src/core/encoding/bytes.ts`, `products.ts` and `utf8.ts`: fixed field order, little-endian values, strict UTF-8, and NaN and `-0` refused on encode and on decode. `tests/contracts/encoding.test.ts` covers the round trip of both product types, the refusals and the golden patch hash `6f9f31c3…` |
| Content hash | `src/core/encoding/hash.ts`: SHA-256 over the canonical bytes, pure, so the service, the client and the harness run the same code. `tests/contracts/hash.test.ts` checks the standard's own vectors and agreement with a platform digest; the `encoding-vectors` row hashes it on every leg |
| Parameter profiles | `src/core/parameters.ts`: `release` and `dev` in one bundle, the canonical descriptor, `planetId` over the profile name and its values, `GENERATOR_VERSION` and `assertGeneratable`. `tests/contracts/parameters.test.ts` covers both profiles and the separation between them |
| Protocol schemas | `src/protocol/`: `PROTOCOL_VERSION = '1'`, the edit `schemaVersion`, canonical headers, `(epoch, sequence)` revisions, product references and identities, planet and world keys, the request and response shapes for products, edits and events, canonical base64, `Server-Timing`, and strict parsers that refuse malformed messages. `tests/contracts/protocol.test.ts` covers what is accepted and what is refused |
| Product endpoint | `src/service/http/products.ts`: `GET /products?key=…` answering with the canonical bytes, the content hash, the echoed key and the source, with profile, planet and world headers, `Server-Timing` and `Cache-Control: private, no-store`. `tests/service/products.test.ts` covers the answer, the stale-key 409 that carries the current key, and the minimum-world-revision 409 |
| Edit endpoint | `src/service/http/edits.ts`: `POST /edits` answering with the outcome, the world revision, the index changes and up to 32 nearest rebuilt products. `tests/service/edits.test.ts` covers each answer |
| Revisions v0 | `src/service/edits/state.ts` and `world.ts`: the in-memory world head, the product revision as the newest revision among the edited bricks, cavity networks and fluid bodies a product reads including its halo, and the edited-product index. `tests/service/revisions.test.ts` covers the read sets, the halo and the index |
| Edit dedupe v0 | `src/service/edits/`: the `(worldId, editId)` lookup before the predecessor check, the held early arrival, the retryable missing-predecessor answer that records no outcome, the recorded rejection and the rejection chain. `tests/service/edits.test.ts` covers each |
| Event stream | `src/service/http/events.ts` and `src/service/events/hub.ts`: a snapshot of the world revision, the edited-product index and the job states, then live revision and job updates and keep-alives, with no replay of old events. `tests/service/events.test.ts` covers the snapshot, the updates, and identical answers with and without a stream open |
| Client request layer | `src/client/requests/`: connects to a world, computes current product keys, fetches and verifies products against the reported hash, the echoed key and the decoded identity, retries once from a stale-key correction, caches verified products, posts edits, consumes events over `fetch` and records the timing split. `tests/client/requests.test.ts` covers verification, the cache and the stale key; `tests/client/fetch-binding.test.ts` keeps the platform `fetch` from being captured |
| Timing instrumentation | `src/service/http/timing.ts` and `src/client/requests/timing.ts`: queue, generation, transfer and upload for every product fetch, reported as `Server-Timing` and accumulated by the client. `tests/client/requests.test.ts` and `bun run demo:03` cover the split |
| Stats overlay | `src/viewer/overlay/`: cold and warm patch latency p50 and p95, per-frame CPU time, GPU time where the browser exposes timer queries, worker queue depth and busy workers, bytes resident, cache hit rate, generation calls per visible patch and bytes sent. `tests/viewer/overlay.test.ts` covers the formatting |
| Repeatable camera paths | `tests/fixtures/camera-paths/`: seven named paths as pure functions of the frame index, each with a golden hash. `tests/traces/camera-paths.test.ts` replays each and compares the hash |
| Debug modes | `src/viewer/debug/`: faces, IDs, neighbors, face diagonals, tiers, bounds and cache state, gated twice — the page origin and the caller the service observes must both be loopback. `tests/viewer/overlay.test.ts` covers the gate |

### Acceptance

| Item | Evidence |
|---|---|
| Encoding round-trips and rejects NaN and negative zero; hashes are stable across runtimes | `tests/contracts/encoding.test.ts` and `tests/contracts/hash.test.ts`; the `encoding-vectors` row agrees on eight legs in [CI run 51617510020](https://github.com/ggpwnkthx/generative-geology/actions/runs/51617510020) — Bun 1.5.0 and Node 24.22.3 on x64 and ARM64, and Chromium 161.0.8219.4, Firefox 162.0.1, WebKit 27.2 and Safari 27.2 on x64 |
| A product can be requested, hashed and drawn end to end, and its hash matches the service's | `tests/service/products.test.ts`, `tests/client/requests.test.ts` and `bun run demo:03`, which fetches a product over HTTP and verifies it in the client. The viewer draws sixteen fetched patches in Chromium with that verification in the path |
| A retried edit with a known ID returns the recorded outcome and is not applied twice; an edit whose predecessor never arrives gets a retryable answer and no recorded outcome | `tests/service/edits.test.ts` and `bun run demo:03` |
| A dig gives new keys only to the products that read the changed bricks or fluid levels, using the revisions v0 index | `tests/service/revisions.test.ts`, with the brick `fluid` channel so a fluid-level edit changes the product bytes as well as the key |
| A `dev` world and a `release` world with the same seed have different planetIds and are never compared | `tests/contracts/parameters.test.ts` and `tests/service/worlds.test.ts`: `/worlds/:id/export` refuses a dev world with 403 and a release world with 501 |
| The overlay reports the latency split, and a camera path replays to the same positions every run | `tests/viewer/overlay.test.ts` and `tests/traces/camera-paths.test.ts`; `bun run demo:03` replays the paths |
| The protocol layer behaves identically over HTTP/1.1 with and without the event stream open | `tests/service/events.test.ts`. The HTTP/2 and HTTP/3 half of this item belongs to sprints 08 and 09, where the hop exists; no protocol code changes for it |

### Carried forward

- **The endpoints serve placeholder products.** Face 0, patch levels 0 to 2 and a 4×4×3 brick region; sprint 06 replaces `src/service/edits/dependencies.ts` and the placeholder generator. The placeholder height is a function of each patch's own 0–1 square, so every patch looks alike.
- **Revisions v0 is in memory.** Nothing survives a restart; sprints 20 and 21 replace the store, not the key algebra or the dedupe semantics.
- **Export is refused.** A dev world answers 403 and a release world 501, until sprint 21.
- **A stale key costs a round trip.** The service answers 409 with the current key and revision rather than serving a stale product, and there is no revalidation yet.
- **v0 product responses are `Cache-Control: private, no-store`** until hosted identity and caching policy exist in sprint 08.
- **An edit returns at most 32 nearest rebuilt products.** Everything else it affected is fetched normally.
- **Old events are never replayed.** A client that misses events must refetch; only the index snapshot vouches for a cached planet-scoped key.
- **The service accepts loopback hosts only**, and debug modes are gated on both the page origin and the caller the service observes, until sign-in arrives in sprint 08.
- **Safari is weekly and on demand, and it can fail to acquire a runner.** [CI run 51614837520](https://github.com/ggpwnkthx/generative-geology/actions/runs/51614837520) was cancelled after fifteen minutes queued with "The job was not acquired by Runner of type hosted even after multiple attempts"; the retry, run 51617510020, was green. A Safari report that disagrees fails the comparison; an absent report never does.
- **Firefox, WebKit and Safari do not run on the development host.** Chromium does; the other two need GTK libraries the container lacks, and Safari needs macOS.
- **The platform `fetch` must not be captured.** Bun does not enforce the browser's receiver check, so `tests/client/fetch-binding.test.ts` is a static guard: a runtime test passed with the bug deliberately reintroduced.
- **The viewer's chunk exceeds Vite's 500 kB warning.** The build is green and the warning is not blocking.
- **HTTP/2 and HTTP/3 equivalence is untested** until sprints 08 and 09 add the hop.

## Numbers

- None estimated or confirmed here. This sprint establishes the measurement method for every latency row.

## Out of scope

- Real product content: the endpoints serve placeholder products until sprint 06.
- Durable edits: transactions, world-head persistence, retry records, compaction and epochs (sprints 20 and 21). Revisions v0 is in-memory on purpose, so that the key algebra is exercised before it is frozen.
- Authorization, limits and sessions (sprint 08).
- HTTP/2 and HTTP/3 equivalence testing (sprints 08 and 09): there is no HTTP/2 hop to test against until the proxy exists.
- Demand-driven selection and job scheduling (sprints 11 and 12).
