# Sprint 18 — Deposit framework: stratigraphy, materials and assays

**Milestone:** 8 · **Depends on:** 15, 17 · **Unblocks:** 19 · **Status:** not started

## Goal

Minerals, fluids and cavities all come from one descriptor, evaluated in stratigraphic coordinates with cross-cutting events applied in age order, so outcrops match what digging reveals.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Deposit descriptor | `src/core/deposits/descriptor.ts` | Host rock and shape; storage type (solid body, fluid in pores, fluid in an open cavity); ordered fill history of time, substance and fill level; present state derived from that history; for cavities, a table of volume by height so a new fluid level can be found without scanning bricks |
| Deposit families | `src/core/deposits/families.ts` | Families defined by permissive tectonic setting, host lithology, age, structural controls and depth; deterministic bounded bodies: veins, alteration halos, intrusions |
| Stratigraphic coordinates | `src/core/deposits/stratigraphy.ts` | Evaluates stratigraphic coordinates and event transforms; inverse deformation samples a pre-deformation coordinate where that is valid |
| Cross-cutting application | `src/core/deposits/apply.ts` | Intrusions and faults overlaid in age order; a filled cavity can become an ore or calcite body, and a new cave can cut an old vein, because event order decides |
| Surface materials | `src/core/terrain/materials.ts` | Render material comes from sampling the volume at the eroded surface, so outcrops match what digging reveals |
| Assays | `src/core/deposits/assay.ts` | Computed only when requested, with defined units and normalization; concentration fields evaluated only for intersecting active bricks or assay requests |
| Channel discipline | `src/core/terrain/` | Ordinary distant surface meshes never trigger ore queries |
| Scenario tests | `tests/deposits/scenarios.test.ts` | Collision belt, divergent ridge, volcanic arc, sedimentary basin and cross-cutting vein, from the research note 02 list |

## Acceptance

- One descriptor and one code path produce solid, pore and cavity deposits; the slice's cave and flooded cavity still come from it.
- Outcrops match the volume sampled just below the eroded surface, at every level.
- Event order decides cross-cutting outcomes, with deterministic tie-breaking for overlaps.
- Assay values are reproducible, in defined units, and absent from products that did not request them.

## Numbers

- None estimated or confirmed here. Brick and passage sizes were fixed on the slice in sprint 07.

## Out of scope

- Cave levels, cavity networks, water-table comparison, collapse and lava tubes (sprint 19).
- Any claim of validated geology: expert review is part of sprint 19.
