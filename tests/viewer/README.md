# viewer

The viewer's parts that need no GPU.

| File | What it holds |
|---|---|
| `viewer-smoke.test.ts` | The page loads the viewer's entry, and neither it nor the streaming generates anything |
| `overlay.test.ts` | The stats overlay, the debug modes and their gate, and what they draw of a patch |
| `streaming.test.ts` | The plan of levels, patches and cave walls as triangles, and the slice streamed from a real service, moved over and dug in |
| `digging.test.ts` | What the overlay says about digging when the page is out of date |
| `partition.test.ts` | What the partition's debug modes draw, held against the partition itself |
| `checks.test.ts` | The sprint board reads the real plan, and nothing but a result makes an item pass |
