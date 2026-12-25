# Viewer

A Vite + Three.js page. It creates a dev world, asks the service for the placeholder region's
patches through `@planet/client`, draws what the client verified, and reports what that cost. It
generates nothing.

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
| `src/main.ts` | The wiring: renderer, client, tiles, overlay, debug modes and the camera-path replay |
| `src/tiles.ts` | What a fetched patch looks like on the flat sheet: placement, vertices, colours and bounds. Pure, so it is tested without a GPU |
| `src/camera-path.ts` | The replay player, and the orbit path the page replays for `?path=orbit` |
| `overlay/` | The stats overlay, per-frame CPU and GPU time, and the GPU timer query when a browser offers one |
| `src/globe.ts` | The same patches on the globe, each in its own QSC cell as the core's partition places it, and the scene's axes: north up, face 0 to the front |
| `checks/` | The sprint board, in development only; see below |
| `debug/modes.ts`, `debug/scene.ts` | The eight debug modes, the rule that says who may use them, and what is drawn on the sheet |
| `debug/partition.ts` | The faces, IDs, neighbours, face diagonals and brick lattice, from the core's partition |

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
| `ids` | Every level 2 cell with its ID as `face.level.x.y`, written upright along the cell's own y axis; the tiles on the sheet have the same colours |
| `neighbors` | A line between every two neighbouring level 2 cells, white across a face edge; a short red line where a cube corner leaves no diagonal neighbour |
| `face-diagonals` | Both diagonals of each face, where the projection's derivative jumps |
| `tiers`, `bounds`, `cache` | The tier, the bounds and the cache state of each tile on the sheet |
| `bricks` | The 16 m bricks along the ground where faces 0, 1 and 4 meet, magnified below the sheet, each in the colour of the face it lies under. A ring on the globe marks the place |

The viewer may draw only what the service generated, until the client-generation trial in sprint
24 (BUILD_PLAN.md, "When the client may generate").
