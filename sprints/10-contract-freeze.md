# Sprint 10 — Contract freeze and practice generator bundle

**Milestone:** freeze gate · **Depends on:** 07, 09 · **Unblocks:** 11, 13 · **Gate:** G3 (contract freeze) · **Status:** not started

## Goal

The projection, numeric, encoding, cache-key, ID and revision contracts stop moving, and a practice generator bundle proves that frozen bundles can be built, hashed, loaded and verified — without releasing one.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Contract documents | `docs/contracts/{projection,numerics,encoding,quantization,cache-keys,ids,revisions,edit-schema}.md` | Each states the rule, the version identifier, and what a change would require |
| Quantization contract | `docs/contracts/quantization.md` | Density representation and grid, material encoding, and the rule that the edit-application path quantizes after every operation, so a checkpointed brick and a fully replayed one are identical by construction |
| Conformance tests | `tests/contracts/` | One suite per contract: projection round-trip and area, numeric policy, encoding byte-for-byte, quantization (random edit sequences, checkpoint at a random point, compare with full replay), cache-key prefixes and composition, ID packing at full width, revision comparison by epoch then sequence, edit-schema validation |
| Change control | `tools/contracts/check.ts`, CI | CI fails when a frozen contract document or its conformance hashes change without a new `generatorVersion`; CI also fails when a generated numbers table is stale |
| Bundle build | `tools/generators/build.ts` | Builds `src/core` — math kernel and all helpers — into a self-contained bundle under `generators/<version>/`, and records the bundle hash and golden hashes beside it |
| Bundle loader | `src/service/generators/`, `src/client/generators/` | Loads the bundle named by a world's `generatorVersion`; refuses to generate if the bundle hash or the startup self-test fails. The client loader exists for the cross-runtime harness and the trial only |
| Client import-graph test | `tests/client-generation/import-graph.test.ts` | Fails if viewer, selection, cache, request or edit-queue code imports `src/client/generators` or `src/client/generation-trial`; this is what makes the client-generation rule structural rather than a convention |
| Golden hash set | `generators/<practice-version>/golden.json`, `tests/cross-runtime/` | Kernel vectors and slice products, per runtime and architecture |
| Practice bundle | `generators/0.0.0-practice/` | Builds, loads in service and client, and reproduces its golden hashes; explicitly marked unreleased |
| Disposability note | `docs/contracts/releases.md` | States that all worlds remain disposable until the release in sprint 24, and that released bundles are never rebuilt or edited |

## Acceptance

- The eight contracts are frozen, each with a passing conformance suite.
- The practice bundle builds, loads in both service and client, and reproduces its golden hashes on every tested runtime.
- The import-graph test passes: no product generation is reachable from the viewer, and the client bundle loader is used only by the harness and the trial.
- No bundle is released: milestones 5 to 9 still change the planet, so `generators/` contains only the practice bundle.
- From this sprint on, a change to a frozen contract is a new `generatorVersion`, and CI enforces it.
- The wave 1 checkpoint is held here: sprints 11–26 are re-estimated with the measured kernel speed, sample count, refinement cost and jobs per view before wave 2 is committed.

## Numbers

- None estimated or confirmed here. This sprint freezes rules, not values; the values it freezes were settled in sprints 05, 07 and 09, and the numbers table is regenerated from `docs/numbers.md`.

## Out of scope

- Releasing a bundle (sprint 24).
- Any change to a frozen contract. If the freeze exposes a defect, the fix is a new version and a recorded decision, not an edit to the contract.
