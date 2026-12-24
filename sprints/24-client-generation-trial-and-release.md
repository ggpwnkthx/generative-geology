# Sprint 24 — Client generation trial and first release

**Milestone:** 10 · **Depends on:** 23 · **Unblocks:** 25 · **Gate:** G4 (first release) · **Status:** not started

## Goal

Client generation is tried one product type at a time and enabled only where it is measurably faster and service-validated, then the first permanent generator bundle is released and accounts open beyond invited users.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Trial harness | `src/client/generation-trial/` | The only client code allowed to call core generation functions for a product the viewer draws; tries one product type at a time, starting with the candidate the table in research note 03 favours, which is not necessarily patch meshing |
| Import-graph enforcement | `tests/client-generation/import-graph.test.ts` | Built in sprint 10 and still passing: viewer, selection, cache, request and edit-queue code import neither `src/client/generators` nor `src/client/generation-trial` |
| Condition 1: same generator | `src/client/generation-trial/` | Runs the same core and `generatorVersion` as the service, and has passed the startup self-test; a runtime that fails may display service data but must not generate |
| Condition 2: faster | `src/client/generation-trial/measure.ts` | Measures p95 time to a usable result, including fetching inputs, on that device and connection, against the service's p95; a type that loses returns to service-only |
| Condition 3: validated | `src/service/http/`, `src/client/generation-trial/` | The service generates the product independently and sends its content hash; a hash supplied by the client is never accepted as proof |
| Provisional-result rules | `src/client/generation-trial/` | Until the hash matches, a client result is drawn immediately but must not be used for collision, edits, saves, disk caching or as input to other generation; on a mismatch the client replaces it with the service's data, logs both hashes and disables that type for the session |
| Scope note | `docs/decisions/0004-client-generation.md` | Records which product types are enabled, with their measured p95 on both sides, and the input bytes, output bytes and the two possible wins — latency and bandwidth — for every candidate tried, including those that lost; lighting, fog, camera movement and drawing received data are not generation, but meshing is and follows the rule |
| Corruption test | `tests/client-generation/corruption.test.ts` | Deliberately corrupted client results are caught and replaced |
| No-client-generation test | `tests/client-generation/disabled.test.ts` | The prototype works fully with client generation disabled |
| Profile test | `tests/client-generation/profile.test.ts` | A `dev`-profile world is never exported, shared, opened after release, or compared against `release` hashes |
| Release pipeline | `tools/generators/release.ts` | Builds the first permanent bundle into `generators/<version>/` with its bundle hash and golden hashes; from then on released bundles are never rebuilt or edited |
| Version support | `tests/cross-runtime/` | Every supported version's golden hashes run in each release |
| Account opening | `src/service/auth/invitations.ts` | Invitation requirement is lifted at release; accounts can be created by anyone the providers allow |
| Permanence note | `docs/contracts/releases.md` | Worlds are kept from now on; a saved world keeps the generator version it was created with; no migration is offered, because checkpoints protect edited bricks but the unedited ground beside them would still change |

## Acceptance

- Deliberately corrupted client results are caught and replaced *(BUILD_PLAN 10)*.
- The prototype works fully with client generation disabled *(BUILD_PLAN 10)*.
- Every enabled product type satisfies all three conditions, with measurements on record, including the input download in the client figure.
- Every candidate tried, including those that returned to service-only, has its input size, output size and both p95 figures recorded.
- The first permanent bundle is built, hashed, loaded by the service, and reproduces its golden hashes on every tested runtime.
- No released bundle is ever edited; a fix that changes output is a new version.

## Numbers

- None estimated or confirmed here. Enabling a product type must not move any confirmed number; if it does, the type goes back to service-only.

## Out of scope

- GPU compute for generation; it may be used for presentation only.
- Sharing or CDN caching of unedited planets, which is a later option.
- Multi-region rollout of the new version (sprint 25).
