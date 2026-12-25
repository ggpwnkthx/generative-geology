# slice

The hand-written slice of sprints 06 and 07: a small continent in an ocean, on a `dev` planet of the
development seed. Real tectonics, drainage and caves come in sprints 13 to 19; this region is placed by hand so
that geometry faults are found first.

| File | What it holds |
|---|---|
| `snapshot.json` | The global snapshot: samples, plates, crusts, rock layers, events and deposits (`readSnapshot`) |
| `drainage.json` | The global drainage graph: one river and two domains (`readDrainageGraph`) |
| `tunnels.json` | Two tunnels to dig. They are edits, not part of the planet |
| `index.ts` | Reads the three files; `openSlice()` returns the opened planet |
| `places.ts` | Named places and a context with a store, for tests |
| `digging.ts` | The tunnels as digs, and helpers that apply them |
| `faulted.ts` | A second planet: the slice with one more fault, younger than every deposit |
| `sites.ts` | Places to dig in the open sea, where nothing has to be refined |

The core never reads these files. It is given the parsed JSON.

`index.ts`, `places.ts` and `digging.ts` import the core by its path, not as a package: the cross-runtime harness uses
them, and CI runs that under Node without an install.

## Map

Latitude and longitude in degrees, present day. One degree is 111 km. The region is centred on 45° E because
that meridian is the edge between cube faces 0 and 1: it runs through both domains, the river and the caves.

```
 lat   43.3        44         45         46        46.7
 4.9    +-----------------------|--------------------+   mountains, up to about 1,200 m
        |                    source                  |
        |        DOMAIN 1       |                    |
  3     |        Upland         |river      | rift   |
  2.7   |                       |    vein ==| 24 |== vein
        |                       |           | km     |
  1.8   +-----------------------X--------------------+   domains join; the river crosses at X
        |          / fault      |           |        |
  0.86  |        /          caves, gorge    |        |
        |      /  DOMAIN 2      |                    |
 -0.44  |~~~~~~~ Lowland ~~~~ mouth ~~~~~~~~~~~~~~~~~|   shoreline
        |        coast          |      seabed        |
 -1.4   +-----------------------|--------------------+   seaward edge; open seabed beyond
```

| Feature | Where | Notes |
|---|---|---|
| Global samples | 12 rows by 8 columns, 6.2° N to 2.6° S, 42° E to 48° E | About 90 km apart, the spacing of 60,000 samples. Beyond them the background is 4,200 m deep |
| Domain 1, Upland | 1.8° N to 4.9° N, 43.3° E to 46.7° E | Inland; 16 samples; drains to domain 2 |
| Domain 2, Lowland coast | 1.4° S to 1.8° N | Coastal; 16 samples, the last row of them seabed 110 to 140 m deep |
| River | 4.52° N, 44.93° E to 0.5° S, 45.02° E | Falls from 842 m to below the sea. Node 7, at 1.8° N, 45° E and 425 m, is where the domains join |
| Margins | Outside both domains | Land and sea that belong to no domain, drawn from the global model and directional noise, like open seabed |

A real planet would have domains everywhere on land. The slice has two, so its continent has undrained margins.

## Sub-basins

`drainage.json` does not list sub-basins. They are numbered when a domain is refined (BUILD_PLAN.md, "Stable
identifiers"), and at the `dev` sizes there are about 130 per domain. The caves' IDs name sub-basin 65 of domain
2. A change to the refinement or to the graph can renumber it: `tests/terrain/slice-fixture.test.ts` then fails and
says what the number has become.

## History

125 steps of 2 million years. Points in `snapshot.json` that belong to an event are where its crust stood **at
the step of the event**; the plates' rotations carry them to the places below.

| Step | Event | Today |
|---|---|---|
| 0 | Crust 1 rides the west plate, 0.3° per step | |
| 20 | Fault, throw 60 m to each side | From 0.15° N, 43.85° E to 1.75° N, 44.65° E: more than 1,000 km from where it formed |
| 45 | Vein, 6 m thick | From 2.62° N, 45.45° E to 45.79° E, and on from 46.01° E to 2.72° N, 46.34° E |
| 90 | Rift splits crust 1 into 2 (west) and 3 (east) | From 45.79° E to 46.01° E, with crust 4 as its floor |
| 90–102 | The plates part, 2 km per step, then move on together | |
| 118 | The upper cave forms full of water, at 175 m | Risen 56 m to 231 m |
| 122 | It drains | |
| 124 | The lower cavity forms full of water, at 189 m | Risen 8 m to 197 m |

## The faulted slice

`faulted.ts` derives a second snapshot in code: the slice, and a fault of step 124 that comes after the flooded cavity.
It runs from north to south, throws the rock 40 m up on its east side and 40 m down on its west side, and fades over 5 km. It
moves rock and deposits, not the ground's height.

| | Where the fault passes | What it does |
|---|---|---|
| Split vein | 45.6° E, on the western half | Cuts it |
| Caves, `openFaulted()` | 45.0012° E, 133 m east of the cube edge | Cuts the drained cave; lifts the flooded cavity whole, to 230 to 242 m, above the river |
| Caves, `openFaulted(THROUGH_CAVITY)` | 45.0017° E, 189 m east of it | Cuts the flooded cavity: 80 m between its halves, one below the river and one above |

The raised part of the drained cave would lie above today's ground, so nothing of it is open there.

## Caves and tunnels

All at 0.86° N, on the east wall of a gorge. The river passes about 430 m west of the cube edge, its bed at 203 m and
its water at 207 m. Distances are east of the cube edge at 45° E.

| | From | To | Elevation |
|---|---|---|---|
| Drained cave | Mouth at 50 m, where the ground is 232 m | 240 m | 231 to 233 m, 24 m above the river |
| Flooded cavity | 150 m | 250 m | 197 to 196 m, below the river; no way in |
| Edge tunnel | Portal at -80 m, on face 0 | 60 m, on face 1 | 218 to 219 m, under 8 m of rock at the edge |
| Joining shaft | The cave's chamber at 170 m | The cavity at 200 m | 232 down to 197 m |

The two cavities differ only in shape, step and fill history. The rock is limestone from 40 to 480 m, with
sandstone above it and shale and granite below.
