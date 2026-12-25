# Viewer

A Vite + Three.js page. It creates a dev world, streams the ground and the caves around one place
through `@planet/client`, draws what the client verified where it is on the planet, lets one dig, and
reports what that cost. It generates nothing.

```
bun run dev            # from the repository root: the service and the viewer together
bun run dev:viewer     # http://localhost:5173/
bun run build          # static build in dist/viewer/
```

With the service running (`bun run dev:service`), `/api` on the dev server is proxied to it. A page
load creates a world unless the URL names one (`?world=<id>`), and the overlay shows the profile,
the world revision and the numbers the performance contract asks for.

## What the page does

| Path | What it holds |
|---|---|
| `src/main.ts` | The wiring: renderer, client, stream, keys, overlay, debug modes and the camera-path replay |
| `src/place.ts` | The `?at=` and `?level=` parameters |
| `src/camera-path.ts` | The replay player, and the orbit path the page replays for `?path=orbit` |
| `streaming/` | What is asked for and how it becomes triangles; see below |
| `overlay/` | The stats overlay, per-frame CPU and GPU time, and the GPU timer query when a browser offers one |
| `checks/` | The sprint board, in development only; see below |
| `debug/modes.ts`, `debug/scene.ts` | The eight debug modes, the rule that says who may use them, and what they draw of the patches and bricks on screen |
| `debug/partition.ts` | The faces, IDs, neighbours, face diagonals and brick lattice, from the core's partition |

| In the address | What it does |
|---|---|
| `?world=<id>` | Opens a world that exists, instead of making one |
| `?at=<latitude>,<longitude>[,<elevation>]` | The place to look at. The default is over the slice's cave |
| `?level=<1 to 17>` | The level around that place, 17 by default. `?level=8` and `?level=6` show the tier cut-offs |
| `?ground=clear` | Starts with the ground see-through, as `g` does |
| `?debug=<modes>`, `?path=orbit` | Debug modes; the camera replay |

`d` digs a sphere of 2 m at the pointer. Dragging turns the view, the wheel zooms, and right-dragging
moves the place, which moves what is streamed.

## Streaming

The level is fixed: how the camera turns or zooms changes nothing. Choosing levels by what is seen is
sprint 11.

| Path | What it holds |
|---|---|
| `streaming/plan.ts` | Which patches. The chosen level reaches 200 m around the place, or a ring of patches; each ring outside is one level coarser, out to whole faces. They cover the planet once, and patches that touch are at most one level apart |
| `streaming/stream.ts` | Fetches them, and the bricks the service names for caves and edits. An edit's answer is taken as it is: a product whose content hash is unchanged is neither fetched nor built again |
| `streaming/patch-geometry.ts` | A patch as triangles. At an edge to a coarser patch it uses `coarserEdges`, so that no gap shows |
| `streaming/brick-geometry.ts`, `ground.ts` | The walls of caves and tunnels, by surface nets, and where they give way to the ground |
| `streaming/view.ts` | The meshes. Each has a planet-fixed anchor in doubles and float32 vertices from there, and is drawn at the anchor less the camera |
| `streaming/digging.ts` | The edit queue, joined to the stream |

What is simple on purpose: the ground and the walls of an opening are not stitched, so its rim is jagged
and small specks show there (sprint 20); water is a blue tint of the walls it touches, not a surface.

## The sprint board

`bun run dev` shows a panel beside the world with every milestone, sprint and acceptance item. The
items come from `sprints/`; a recorded status never makes one pass. What does is named per item in
`checks/evidence.ts`:

- **page** checks, in `checks/browser.ts`, run in this browser against the live service;
- **gates** and **test files** run on the host, in `tools/checks/host.ts`, because a browser cannot.

*To read* marks an item that is a written document, *untested* one that should have a result and
has none, and *planned* one whose sprint has not started. Closing a sprint means adding its evidence:
`tests/viewer/checks.test.ts` fails while a complete sprint has an item without any, or when an item
is reworded away from its entry. A built viewer contains none of this.

## Debug modes

The debug modes — faces, IDs, neighbours, face diagonals, tiers, bounds, cache state and bricks — are
available only on a loopback origin that the service also recognises as loopback, until sign-in
arrives in sprint 08. `?debug=faces,cache` turns modes on, and the number keys 1 to 8 toggle them.

| Mode | What it draws |
|---|---|
| `faces` | Each face's outline, just inside its edges, and its number |
| `ids` | Every level 2 cell with its ID as `face.level.x.y`, written upright along the cell's own y axis |
| `neighbors` | A line between every two neighbouring level 2 cells, white across a face edge; a short red line where a cube corner leaves no diagonal neighbour |
| `face-diagonals` | Both diagonals of each face, where the projection's derivative jumps |
| `tiers`, `bounds`, `cache` | The tier, the bounds and the cache state of each patch on screen |
| `bricks` | The 16 m bricks that are loaded, and those along the ground where faces 0, 1 and 4 meet, each in the colour of the face it lies under |

The viewer may draw only what the service generated, until the client-generation trial in sprint
24 (BUILD_PLAN.md, "When the client may generate").
