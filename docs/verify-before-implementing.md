# Verify before implementing

Dated external claims that the plan relies on. Several postdate what can be checked from the plan alone, and the plan pins versions as decisions — a stale pin becomes a wrong decision silently. Re-check each item before the sprint that depends on it, and record the date and the result here.

| Claim | Where it is used | Checked on | Result | Checked by |
|---|---|---|---|---|
| RFC 10017 (August 2026) ranks the backend-for-frontend pattern as the most secure of its three browser architectures | research note 04, identity | | | |
| Dex 2.46.1 is current; its generic OpenID Connect connector accepts `scopes: ["identify"]` and `userNameKey: sub` for Discord, and rejects sign-in without PKCE | research note 04, sprint 08 | | | |
| Discord publishes an OpenID Connect discovery document and `sub` is the stable Discord user ID | research note 04, sprint 08 | | | |
| Dex's GitHub connector is stable; its SAML connector is unmaintained and likely vulnerable | research note 04 | | | |
| Bun's HTTP/3 is experimental; the release that introduced it advised against production use | research note 04, sprint 08 | | | |
| Bun's default idle timeout is 10 s and Caddy reuses a connection for 2 minutes, which is why the service uses 180 s and the proxy 60 s | research note 04, sprint 08 | | | |
| Caddy 2.11.9 enables HTTP/3 and 0-RTT by default; `0rtt off` disables early data | research note 04, sprint 08 | | | |
| WebTransport reached all major browsers in March 2026 (Safari 26.4) | research note 04 | | | |
| `Math.sqrt` is exactly specified from ES2025; earlier engines are implementation-approximated | research note 03, numeric policy | | | |
| Engine check: Bun 1.5.0 and Node 24.22.3 agree on arithmetic with `Math.sqrt` and on a project-owned sine, agree on `Math.pow`, and differ on `sin`, `cos`, `tan`, `atan`, `atan2`, `exp`, `log`, `sinh`, `cbrt`, `hypot` | research note 03 | 2026-12-23, x64 and ARM64, Node 24.22.3 and Bun 1.5.0, `research/engine-check.ts` in [CI run 51463742067](https://github.com/ggpwnkthx/generative-geology/actions/runs/51463742067) (`ubuntu-24.04` and `ubuntu-24.04-arm`); x64 also reproduced locally | Matches the note on both architectures: the allowed rows agree across all four legs, `Math.pow` agrees, and each of the ten other forbidden rows differs between Node and Bun on ARM64 as on x64. The project-owned sine's worst-case error against the host `Math.sin` is 3.89e-13 on every leg. Firefox still untested | CI run 51463742067, artifacts compared row by row |
| The widened engine check agrees across runtimes on the rest of the allowed set — `Math.fround`, `Math.imul`, `Math.floor`, `Math.abs`, `%` on negative operands — and on the `-0`, NaN, denormal and extreme-argument cases | research note 03, sprint 02 | 2026-12-23, x64 and ARM64, Node 24.22.3 and Bun 1.5.0, `research/engine-check.ts` in [CI run 51463742067](https://github.com/ggpwnkthx/generative-geology/actions/runs/51463742067) | Agrees on every widened operation over finite and extreme inputs, and on the NaN counts: all four legs give identical hashes and NaN counts. Firefox still untested | CI run 51463742067; local x64 run during the planning review |
| PROJ's QSC figures: level 5 cell areas equal to 0.02%, round trip under 1 µm, shared edge to 0.01 mm, grid-line turn of about 25° across a face diagonal, face scale 6/π | research note 01, sprint 04 | | | |
| Tectonics paper timings: about 1.9 s per step at 500,000 samples, 13.1 s ocean-crust generation, 7.7 s rifting, 0.19 s per step at 60,000 | BUILD_PLAN numbers, sprint 05 | | | |
| Uplift rate of 0.6 mm per year in subduction zones, giving 1.2 km of rise per 2-million-year step | research note 02 | | | |
| etcd v3.6 majority behaviour for a three-member lease store | research note 05, sprint 25 | | | |
| PostgreSQL synchronous replication waits for the standby before confirming a commit | research note 05, sprint 21 | | | |

## Rules

- A claim is verified when someone has checked the primary source and recorded the date and result here. Reading a secondary summary is not verification.
- A claim that cannot be verified before its sprint is a risk, not a blocker: record it as unverified and give the sprint a fallback.
- The engine check is the one claim that can be re-run locally at any time: `bun research/engine-check.ts` and `node research/engine-check.ts`, then compare the printed hashes. Node 24 strips the types natively, so there is no build step. To compare mechanically, save each run's JSON as `engine-check-<arch>-<runtime>/engine-check.json` and run `bun .github/scripts/compare-engine-check.ts` over those files.
