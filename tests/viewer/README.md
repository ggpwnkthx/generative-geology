# viewer

The viewer's parts that need no GPU.

| File | What it holds |
|---|---|
| `viewer-smoke.test.ts` | The bare globe is a function of the fixed seed; the page's entry generates nothing |
| `overlay.test.ts` | The stats overlay, the debug modes and their gate, and the tiles on the sheet |
| `partition.test.ts` | What the partition's debug modes draw, and the patches on the globe, held against the partition itself |
| `checks.test.ts` | The sprint board reads the real plan, and nothing but a result makes an item pass |
