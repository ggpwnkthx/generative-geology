# Sprint 03 — Protocol, canonical encoding and instrumentation

**Milestone:** 1 · **Depends on:** 01, 02 · **Unblocks:** 06, 08 · **Status:** not started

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

## Numbers

- None estimated or confirmed here. This sprint establishes the measurement method for every latency row.

## Out of scope

- Real product content: the endpoints serve placeholder products until sprint 06.
- Durable edits: transactions, world-head persistence, retry records, compaction and epochs (sprints 20 and 21). Revisions v0 is in-memory on purpose, so that the key algebra is exercised before it is frozen.
- Authorization, limits and sessions (sprint 08).
- HTTP/2 and HTTP/3 equivalence testing (sprints 08 and 09): there is no HTTP/2 hop to test against until the proxy exists.
- Demand-driven selection and job scheduling (sprints 11 and 12).
