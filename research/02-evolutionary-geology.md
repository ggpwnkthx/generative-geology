# Deterministic evolutionary geology research

## Planet-scale model
Recommended baseline: a coarse time-stepped tectonic model with spherical plate polygons or a coarse crust mesh, seeded plate angular velocities, and crust type, thickness and age. Compute relative tangent motion at boundaries; classify convergence, divergence and shear. Model subduction, collision and rifting with ordered approximate rules; create crust and record uplift and basin events. Persist coarse snapshots and event metadata; do not simulate the entire high-resolution world. Parameters are design choices requiring calibration.

Cortial, Peytavie, Galin and Guérin, Procedural Tectonic Planets, describes plate interactions and approximate crust evolution followed by high-resolution amplification: https://perso.liris.cnrs.fr/eric.galin/Articles/2019-planets.pdf

Relevant details:
- Steps of 2 million years. The default uses 500,000 samples (about 35 km by the authors' figure) at about 1.9 s per step on average; 60,000 samples take about 0.19 s.
- That average leaves out two slower operations, ocean-crust generation (13.1 s at 500,000 samples) and plate rifting (7.7 s), which run every 20 to 120 million years. With them, 250 million years takes about 5 to 8 minutes. At 250,000 samples the three figures are 1.24, 3.58 and 1.50 s, or about 3 to 4 minutes in total.
- It includes continental erosion and trench sediment, but no rivers. The authors suggest combining it with river-network methods as future work, and warn that this makes each step slower. Drainage here is therefore new design work.
- The authors present it as plausible graphics modeling, not physically accurate prediction. Passive margins and hot spots are not modeled.

Angular velocity produces local tangent velocity v = ω × (R p), for unit direction p. For a boundary normal n, relative normal and tangent components are based on vB - vA; specify orientation to interpret signs. This classifies motion but does not determine subduction polarity, deformation, heat or geological age: those require additional rules and state.

## Frames of reference for moving crust
An event happens to rock, and the rock then moves. An index of where events occurred would look for old faults in the wrong place.

- Give each piece of crust a stable ID and a reference frame fixed to its plate.
- Store event geometry in that frame, with step, order, bounds and parameters.
- Store each plate's rotation per step as a normalized quaternion. Composing them moves an event from its own time to the present.
- At the end of the simulation, compute present-day bounds and build the spatial index from those. Regional queries never replay plate motion.
- Give each regional feature to its **formation cell**: the fixed-level cell, in the event's frame, where its anchor formed. To query an area, carry it back into that frame with the stored rotation, generate the features of the formation cells it touches, then carry them forward.
- Rotation describes only sideways movement. Also record how far each sample's rock rises or sinks at every step, separately from its surface elevation, which erosion and deposition change as well.

| Change to crust | Rule |
|---|---|
| Rift | Both children inherit earlier events and formation cells, clipped to their own area |
| Merge or accretion | Crust keeps its ID and history; its frame follows the new plate from that step |
| Subduction | Events on lost crust are retired; effects on the overriding plate are new events there |
| Collision shortening | Rigid rotation is only approximate; record accumulated displacement and widen event bounds by it |

Formation cells matter when a rift splits a feature. If features belonged to the cells they lie in today, the two halves would be generated from different seeds and would not match. In a small test, the halves agreed at 99.8% of points along a rift with formation cells, and at 5% with present-day cells.

## Regional evolution
Represent history as stable events. Apply deposition, folding, faulting, intrusion, metamorphism and erosion in the order given by the generated chronology. Store unconformities and cross-cutting relationships explicitly; event composition need not be invertible, and overlaps require deterministic tie-breaking. Construct regional descriptors lazily. Surface elevation and subsurface geology must derive from the same history, with bounded noise only as detail.

For layers and structures, use scalar fields or implicit surfaces. Inverse deformation may sample a pre-deformation stratigraphic coordinate, but faults, truncation and intrusions require explicit handling. A British Geological Survey report by Newell treats faults as breaks in the interpolated field and builds a separate function for each conformable package between unconformities: https://nora.nerc.ac.uk/527473/1/ImplicitModelling.pdf

Cordonnier et al., Sculpting Mountains, is a further lead on terrain driven by subsurface layers. It has not yet been reviewed for this plan: https://www.cs.purdue.edu/homes/bbenes/papers/Cordonnier18TVCG.pdf

## Uplift, drainage and erosion
Cordonnier et al., Large Scale Terrain Generation from Tectonic Uplift and Fluvial Erosion, uses stream-power erosion and a stream graph over the whole domain to derive large-scale landforms: https://hal.archives-ouvertes.fr/hal-01262376 (DOI 10.1111/cgf.12820). Its input is a user-painted uplift map. Feeding it simulated uplift, and splitting the graph into lazily refined domains, are this project's additions and need their own tests.

Erosion has upstream and temporal dependencies, and sedimentary layers are the product of erosion elsewhere. Isolated per-patch erosion therefore cannot give coherent watersheds, and erosion cannot be added after the stratigraphy. Use four tiers:

| Tier | Spacing | When | Responsibility |
|---|---|---|---|
| Global | ~32 km | World creation, every step | Uplift, precipitation, drainage graph, erosion and deposition volumes, sea level |
| Domain | ~1.1 km | On demand, per drainage domain | Main valleys and divides between fixed inlets and outlet; division into sub-basins |
| Regional | ~140 m | On demand, per sub-basin | Valleys, river courses and floodplains within the domain result |
| Local | ~1 m | On demand, per patch or brick | Band-limited detail, about seven doublings finer than regional |

**Which patches use which tier.** A render patch's quadtree level decides its tiers: global alone up to level 5, domain detail from level 6 and sub-basin detail from level 8. Level already reflects viewing distance, so little is lost by not consulting the camera again, and every patch has exactly one result. Set the cut-offs from each tier's amplitude limit, so that a missing tier stays below the visible-error limit at the distances where its level is drawn. Collision and digging always use every tier.

**Why a domain tier is needed.** At ~32 km spacing one global sample covers about 1,000 km². A domain of that size would be a single sample, so its edges would be grid-cell edges rather than watershed divides. A domain therefore groups about 32 samples (~32,000 km²). Refining all of it at ~140 m would take about 1.7 million samples, so it is refined in two smaller jobs:

| Job | Area | Spacing | Samples |
|---|---|---|---|
| Domain | ~32,000 km² | ~1.1 km | ~27,000 |
| Sub-basin | ~1,000 km² | ~140 m | ~52,000 |

Each sub-basin has about 840 samples at the domain tier to define its divides. Grouping also cuts river-level history: 125 steps at 4 bytes take up to 250 MB with one outlet per global sample, but about 8 MB with one per domain. Per-sample values are therefore kept only during world creation. The cost is a second job on a first visit.

**Bounded refinement.** The global graph fixes each domain's inlets, outlet, elevations at those points and incoming discharge, along with the outlet's river-level history. A domain can then be refined without solving its upstream area. The domain result fixes the same values for each sub-basin. A sub-basin's old river levels stand as far above its own river as its domain's levels stand above the domain's outlet. Domains and sub-basins follow watershed divides rather than square cells, so most boundaries should be natural ridges; domain divides are only as precise as the global grid. Shared boundary elevations come from a function of the boundary's own ID, so both sides agree in any order. Whether the results look natural is unproven; test it with two adjacent domains and their sub-basins in the vertical slice, before IDs are frozen.

**River-level history.** A cave forms at the level of the nearby river and then moves with the rock. Cave generation therefore needs to know how high each old river level stands in today's rock. Domains exist only at the end of the simulation, so this is traced afterwards.

1. During creation, keep every sample's elevation and rock uplift at each step (about 500 MB, temporary). When crust is resampled, also record which earlier sample each new one came from.
2. After dividing the final drainage graph into domains, follow each outlet's crust backward through those links and its plate's rotation, reading both values at each step.
3. For each step, add all the rock uplift since then to the outlet's elevation at the time.
4. Stop when the crust formed or last rose above sea level. No land drainage history exists before that, so no solution-cave levels are created from it.
5. Store the result once per domain and discard the per-step values.

Elevation alone would give the wrong caves. Suppose the rock rises 200 m in a step while the river cuts down 200 m. The outlet's elevation has not changed, yet the old river level now stands 200 m above the river, and its cave is dry. The effect can be large: at the tectonics paper's base uplift rate for subduction zones, 0.6 mm a year, rock rises 1.2 km in one step. Cave studies use the same link in reverse, reading river cutting and uplift from old passages: https://nora.nerc.ac.uk/id/eprint/538692/1/Nehme%20et%20al_2019_3rd_Rev-ARF.pdf

Two approximations remain. The present outlet's crust stands in for earlier drainage, although older rivers may have used other outlets. Each domain is also treated as rising in one block, although uplift can vary across its roughly 180 km. Both approximations should be shown to a geological expert before a cave generator is built on them, not after; the plan holds the first expert review at the end of the global model, before regional and deposit work.

**Substeps.** A 2-million-year step can hide several cave levels. Between two steps, divide the change in river level into seeded pauses and drops (or rises) that match the stored values at both ends. One schedule applies to a whole river basin: every domain and sub-basin that ends at the same sea outlet or closed basin moves through the same fraction of its own change at the same time. Elevation and uplift both follow that fraction, so a river that runs downhill at both ends of a step does so throughout. Seed the schedule from the basin's final domainId and the step. Substeps affect cave levels only and do not feed back into the global simulation.

**Sea level and climate.** Choose sea level from a target ocean fraction at each step. Begin with precipitation based on latitude and distance from the ocean, reduced behind mountains. Closed basins are valid outlets.

**Ocean floor.** Drainage domains follow rivers, so the seabed needs its own rule.

- **Coast:** a domain that reaches the sea also takes in the seabed beside it, out to about 200 m depth, but at least one and at most two global samples beyond the shore. The upper limit matters because some continental shelves are hundreds of kilometers wide. These samples count toward the domain's ~32, so the job stays the same size. The shoreline then lies inside one refined area instead of on its edge. Below sea level, refinement lays down sediment and shapes the slope but carves no rivers.
- **Open seabed:** everything farther out belongs to no domain and starts no refinement jobs. It is the global elevation plus band-limited 3D noise at every scale from ~32 km to ~1 m, about 15 doublings. Stretch the noise along the direction of the nearby spreading ridge, and weaken it on older crust, where sediment has buried the hills. It declares an amplitude limit like every other stage.
- **Join:** blend the two across the outer part of the coastal domain, so that no step shows at its seaward edge.

Noise is a fair stand-in here. Goff and Jordan describe seafloor hills statistically, as a random surface with a preferred direction: https://www.osti.gov/biblio/5471173. The deep floor is also mostly hidden beneath static oceans, so more detailed landforms are deferred.

Validate river connections, downhill flow, and the balance of eroded, deposited and ocean-exported volume. Local detail must be clamped near channels so it cannot dam a river.

## Deposits
Minerals, fluids and caves share one descriptor:

- host rock and shape
- **storage type:** solid body, fluid in rock pores, or fluid in an open cavity
- **fill history:** ordered entries of time, substance and fill level
- present state, calculated from that history
- for cavities, a table of volume by height, so a new fluid level can be found without scanning bricks

### Mineralization
Define deposit families by permissive tectonic setting, host lithology, age, structural controls and depth, then generate deterministic bounded bodies such as veins, alteration halos or intrusions. Evaluate concentration fields only for intersecting active bricks or assay requests. USGS mineral-resource methodology combines permissive tracts, grade/tonnage models and estimates of undiscovered deposit numbers. It is a useful conceptual grounding but does not prescribe a procedural ore generator: https://www.usgs.gov/publications/quick-start-guide-version-30-eminers-economic-mineral-resource-simulator

### Fluids and caves
**Rule: a cave is a cavity deposit whose fluid has drained.** Shape and contents are separate. Something first makes the cavity, usually the fluid itself, and later changes decide what fills it.

| Origin | How the cavity forms | What drains it | If it does not drain |
|---|---|---|---|
| Solution cave | Water dissolves limestone, marble, gypsum or salt along fractures and bedding, mainly just below the water table | The water table falls as rivers cut down or land rises | Flooded cavity |
| Lava tube | A crust hardens over flowing lava | Supply stops and lava runs out downslope | Solid basalt body |

This follows published descriptions. USGS places the first stage of solution-cave growth chiefly just below the water table: https://pubs.usgs.gov/gip/7000072/report.pdf. Passages drain when streams deepen their valleys: https://ikc.caves.org/node/26. Lava tubes empty when an eruption ends or its lava is diverted: https://www.nps.gov/havo/learn/nature/lava-tubes.htm.

**Limit of the rule.** Most underground water, oil and gas sits in small pores rather than open space. Draining it leaves drier rock, not a cave. Only the cavity storage type can become a cave.

**Generating solution caves**
1. Take the river-level history of the sub-basin, derived from its domain's history with substeps added. Long pauses at one level become passage levels. Where the river has since cut down through rising rock, older levels stand higher and drier. Drop any level above today's ground, because the rock that held it has eroded away.
2. Where a level crosses soluble rock, grow a connected network along fractures and bedding, from recharge points toward a spring at the river.
3. Compare each passage with the present water table: above is air, below is water, and crossing it gives a lake or stream.
4. Apply later events. Minerals may line or fill the space, a rising water table may flood it again, and a roof too thin for its span collapses into a sinkhole.

A filled cavity can therefore become an ore or calcite body, and a new cave can cut an old vein. Event order decides which.

**Digging into cavities.** Connected still water settles at one level. When digging opens a cavity that holds fluid, or joins cavities, treat all the connected space, natural and dug, as one fluid body with one level. If any part connects to the water table, that is the level. Otherwise the body keeps its volume, but never stands higher than its lowest opening to the surface. Save the body once, under the revision of the edit that created it, so that joined networks cannot disagree.

**Simplifications.** Natural networks stay inside one sub-basin. Water levels change only when digging connects spaces, and then settle at once. The growth rule produces plausible patterns and does not simulate chemistry. Caves formed by waves, wind, rockfall or open fractures do not fit the drained-fluid rule and are deferred.

## Plausibility, which determinism cannot establish
Every property in this note's tiers — reproducibility, volume balance, continuity across boundaries, order independence, seam-free joins — is a self-consistency property. A model with no continents, or with 40 km mountains, satisfies all of them. Plausibility therefore needs its own measurements and its own reviewer:

- **Metrics.** Hypsometric curve; land and ocean fraction; plate count and angular-speed distribution; fraction of boundaries by class; crust area and age distribution; drainage density; fraction of closed basins; elevation statistics by tectonic setting; and the fraction of land whose river-level histories are usable.
- **Calibration targets.** Each metric needs a stated range that a plausible planet should land in, recorded in a decision record, so that "calibration" has a definition and a later retune has something to compare against. Parameters are design choices requiring calibration; the paper's defaults are a starting point, not a target.
- **Reviews.** One expert review after the global model and river-level histories, before caves and deposits are built on them; a second after caves, fluids and collapse. Neither is a claim of predictive accuracy, and the project's own standard — geological plausibility, not an Earth simulator — is what they check.

## Test scenarios
Test at least a collision belt, divergent ridge, volcanic arc, sedimentary basin and cross-cutting vein. Also test an outlet whose crust moved between plates or formed partway through the history, a river that cuts down as fast as the rock rises, several cave levels within one step, a fault that has moved far from where it formed, a feature split by a later rift whose halves must match, a multi-level solution cave with its lowest level flooded, a tunnel that joins a flooded cavity to a dry cave, a drained and an undrained lava tube, a porous aquifer that drains without forming a cave, a cavity later filled by minerals, and a coast with open seabed beyond it. A geological expert and domain-specific deposit references are necessary before labeling output scientifically realistic.
