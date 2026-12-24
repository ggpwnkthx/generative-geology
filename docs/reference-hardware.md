# Reference hardware

Every measured number in [numbers.md](numbers.md) is stated against a reference setup. This file
records that setup as the measurements are made:

| Recorded here | Sprint |
|---|---|
| The development host, used as both service and client | 01 |
| The browsers the cross-runtime harness runs in | 02 |
| The hosted service, the proxy and the reference connection | 09 |

Figures read from the machine itself, on 2026-12-23. Nothing here is a benchmark result.

## Service — development host

| Item | Value |
|---|---|
| CPU | AMD Ryzen 7 5800X, 8 cores / 16 threads, x86_64 |
| Memory | 8 GiB to the container (cgroup `memory.max` = 8,589,934,592); the host has 32 GiB |
| GPU | AMD Navi 21 (PCI ID 1002:73bf, `amdgpu` driver), passed through to the container |
| OS | Fedora Linux 45 container image, kernel 7.3.6-ogc4.1.fc45.x86_64 |
| Bun | 1.5.0 (revision 9749a871a) |
| Node | 24.22.3, used only as the V8 representative in the cross-runtime harness |

The service reference for budgets is the hosted instance, which is chosen in sprint 08 and
measured in sprint 09. Until then, timings taken on this host are development timings.

## Client — same host

| Item | Value |
|---|---|
| CPU, memory, GPU, OS | as above |
| Chromium | 161.0.8219.4 (Playwright 1.66.1, headless). The viewer was loaded on 2026-12-23 and drew the placeholder planet with the service's health in the overlay. On 2026-12-24 the cross-runtime harness ran in it and produced the same three rows as Bun and Node on this host |
| Firefox | Playwright firefox v1589 (Firefox 162.0.1) is downloaded but **has not run here**: this container has no GTK libraries and no root to install them, so the browser cannot be launched |
| WebKit | Playwright webkit v2413 (WebKit 27.2) is downloaded and **has not run here**, for the same reason |
| Safari | not available on Linux. The CI job `cross-runtime browser (safari)` runs it on `macos-14` through `safaridriver`, weekly and on demand; it has not run yet |

The viewer has run in Chromium only.

The three browsers the numbers table names — current desktop Chrome, Firefox and Safari — are the
sprint 02 confirmation of `Runtimes tested`, and that row is **not yet confirmed**: Chromium is the
only browser that has produced a report on this machine, and Safari cannot be run on Linux at all.

CI covers the rest. The job `cross-runtime browser` runs Chromium, Firefox and WebKit on
`ubuntu-24.04`, where `bunx playwright install --with-deps` can install what they need; the job
`cross-runtime browser (safari)` runs real Safari on `macos-14` through `safaridriver`, weekly and
on demand, because it needs a macOS runner and Safari has no headless mode. WebKit is the engine
Safari is built on and the closest a Linux runner gets to it; it is not Safari, and a report from it
must not be read as one.

## Not recorded yet

- **ARM64.** CI runs the workspace on `ubuntu-24.04-arm`, but nobody has recorded that runner's
  CPU or memory. The engine check and the cross-runtime harness have run there and agree with x64
  (see [verify-before-implementing.md](verify-before-implementing.md)). The kernel vectors have not
  yet been hashed on ARM64: that leg runs in CI, not on this host.
- **The hosted service and the reference connection** (50 ms round trip, 50 Mbit/s): sprint 09.

## How these were read

```
grep -m1 'model name' /proc/cpuinfo      # CPU
nproc                                     # logical CPUs
cat /sys/fs/cgroup/memory.max             # memory limit
cat /sys/class/drm/card1/device/uevent    # GPU
uname -srmo; cat /etc/os-release          # OS
bun --version; bun --revision             # Bun
node --version                            # Node
```
