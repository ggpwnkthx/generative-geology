# Cross-runtime harness

The same core source must give the same bytes on every tested runtime and processor. This
directory runs the core and records what it produced; CI runs it on eight legs — Bun and Node on
x64 and ARM64, and Chromium, Firefox, WebKit and Safari on x64 — and fails when a row disagrees, a
leg is missing, or the harness grows a row nobody has classified. Safari is compared whenever it is
present and is never required.

```
bun  tests/cross-runtime/harness.ts > out/cross-runtime.json
node tests/cross-runtime/harness.ts > out/cross-runtime.json
bun  tests/cross-runtime/browser.ts --browsers chromium,firefox,webkit --arch x64 --out out
bun  tests/cross-runtime/safari.ts --arch arm64 --out out     # macOS only
bun  tests/cross-runtime/compare.ts --browsers out/cross-runtime-*/cross-runtime.json
```

`cross-runtime.test.ts` runs the Bun and Node legs on the local machine as part of `bun test`.

## The rows

| Row | What it hashes |
|---|---|
| `seed-normalize` | The NFC bytes of sixteen seed texts, each length-prefixed. The layout is the one sprint 01 used, so the hash is unchanged |
| `kernel-vectors` | Every vector of the full set in `tests/numerics/vectors.ts`: its position, its arguments and its result |
| `selftest` | The startup self-test's own hash, so a runtime whose kernel disagrees shows up here as well as in the self-test |
| `encoding-vectors` | The canonical bytes and content hashes of products covering every type, every channel and extreme identity fields; both profiles' planetIds; and whether the encoder still refuses NaN and negative zero |
| `partition-vectors` | Directions, face coordinates, owning cells (also a few ulps off), packed and text IDs, neighbours, bricks, normals, slopes and flow directions, over a grid on all six faces that includes every edge, corner and diagonal |
| `slice-patches` | Hashes of patches of the hand-written slice: both sides of each tier cut-off, read from the profile, the finest level, the shore and the seaward edge |
| `slice-features` | Hashes of its feature sets: the two cavities, half of the split vein, the fault |
| `slice-bricks` | Hashes of its bricks: the mouth of the cave, the shaft's place, the flooded cavity, ore |
| `slice-dug` | The same bricks, and the patches the edge tunnel's portal opens, after digging it and the shaft that joins the two cavities |
| `slice-water` | The level the water settles at after each of those digs, and how much each says it changed |

The `slice-` rows are built in `slice.ts`, one hash for each product. `harness.ts --slice` prints those, which is
how to find the product that differs when a row does. `slice-hashes.test.ts` compares them between Bun and Node
on the local machine, and holds `compare.ts` to failing on each of the rows.

The rows are built in `rows.ts`, which uses no platform API at all — not `process`, not
`node:crypto`. That is what lets the browser leg report exactly the same rows: the browser leg
bundles `browser-entry.ts`, which imports `rows.ts`, and the hash is the core's own SHA-256 — the
same function that hashes a product — rather than a digest taken from the host. Node is the V8 representative — Bun is
JavaScriptCore — so a disagreement between the two is a real engine difference, not a
configuration difference.

## The engine check

`engine-check.ts` is the measurement the numeric policy rests on: the allowed operations agree bit
for bit across engines, the forbidden ones do not. It began as `research/engine-check.ts` and was
promoted into the suite in sprint 02. It is deliberately independent of `src/core`: it measures the
engines, not the kernel, so it keeps its own project-owned sine. CI runs it on the same four Bun
and Node legs and compares the reports with `.github/scripts/compare-engine-check.ts`.

## Browsers

`browser.ts` bundles the entry with `Bun.build` for the browser target (`bundle.ts`), runs it in
each browser through Playwright, and writes one report per browser in the layout `compare.ts`
expects. A browser that cannot be launched is an error, so a leg that did not run cannot read as a
pass.

Playwright is a development dependency of this workspace; its browsers are installed with
`bunx playwright install --with-deps <browser>`. **WebKit is the engine Safari is built on, and it
is the closest a Linux machine gets to Safari — it is not Safari**, and a report from it must not be
read as one.

## Safari

`safari.ts` runs the same rows in real Safari. Playwright cannot drive Safari, so this leg speaks
W3C WebDriver to `safaridriver`, which ships with macOS:

```
sudo safaridriver --enable     # once
safaridriver -p 4445 &
bun tests/cross-runtime/safari.ts --arch x64 --out out
```

The architecture is read from `uname -m`, so a report says what the machine is. CI runs this leg on
`macos-15-intel`: `macos-14` resolves to an ARM64 runner configuration this repository cannot use,
and the job is cancelled before it reaches a runner.

It serves the same bundle from a loopback server, opens a session, navigates to the page and asks it
for the report through an asynchronous script. `webdriver.ts` is the protocol client — `fetch` and
JSON, no dependency — and `safari.test.ts` drives that client against a stub driver and pins every
request it makes, because the protocol is this leg's risk and a failure on a macOS runner is hard to
read.

Safari has no headless mode and needs a macOS runner, so CI runs this leg **weekly and on demand**,
not on every push. `compare.ts` compares a Safari report whenever one is present and never requires
one; a Safari report that disagrees still fails the comparison. Which browsers have actually run is
recorded in [docs/reference-hardware.md](../../docs/reference-hardware.md).
