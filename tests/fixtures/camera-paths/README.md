# Camera paths

The named traces a replay uses: `flyover`, `horizon`, `near-plane`, `face-seam`,
`camera-in-terrain`, `surface-travel` and `rapid-rotation`.

A path is a pure function of its frame index, built from the deterministic kernel in
`@planet/core` rather than from the host's `Math`. That is what makes a replay repeatable: the same
frame gives the same camera on every runtime, and `pathHash` gives a single value two machines can
compare.

The paths are written against a planet of radius 1 at the origin. The scene the viewer draws today
is a placeholder, so these are not yet traces over real terrain — sprint 04 gives a patch a place on
the planet, and the paths move onto that geometry without changing shape.

`tests/traces/camera-paths.test.ts` replays every path twice from a clean start, checks that the two
replays agree, and pins each path's hash.
