# measure

Scripts that measure the hand-written slice for `docs/numbers.md`. `bun test` runs none of them.

```
bun tests/measure/slice.ts --out docs/measurements/sprint-07-slice-x64.json   # everything, about 2 minutes
bun tests/measure/slice.ts --only shape                                       # what the slice looks like, about 15 s
bun tests/measure/slice.ts --only cost                                        # jobs, products and the service
bun tests/measure/slice.ts --only frames                                      # the viewer's main thread
```

| File | What it measures |
|---|---|
| `slice.ts` | Runs the others in processes of their own and writes the summary |
| `shape.ts` | Sizes, what each tier adds, what is left of the slice's features at each level, how narrow a cave can be. The same on every machine |
| `jobs.ts` | Whole refinement jobs, the first of a process apart; alone, and eight processes at once |
| `products.ts` | Patches by level, and the bricks of the slice's caves |
| `served.ts` | The viewer's fixed view from a local service, and the answers to digs |
| `frames.ts`, `frames-page.ts` | The main thread's work in a frame, in headless Chromium |
| `clock.ts` | Clocks, percentiles, the load on the host and the record of the machine |

The timings take longer than a minute because each runs alone, after a quiet moment: with other work on the
machine the same jobs took up to 40% longer.

`frames.ts` needs a Chromium that Playwright can start, or `--connect ws://...` to a Playwright server. It says
nothing about a graphics card: it asks for every draw with no triangles in it.
