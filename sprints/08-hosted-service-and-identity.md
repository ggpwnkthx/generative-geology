# Sprint 08 — Hosted service, transport and identity

**Milestone:** 3b · **Depends on:** 03 · **Runs alongside:** 06, 07 · **Unblocks:** 09, 21 · **Status:** not started

## Goal

The same slice runs on an internet-hosted service behind a proxy that speaks HTTP/3, with sign-in through Dex, invitations, per-user caps and authorization on every request.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| Proxy | `deploy/proxy/` | Terminates HTTP/3 over QUIC with automatic fallback to HTTP/2 and HTTP/1.1; the service is unreachable except through it; proxy-to-service idle timeout 60 s |
| Service timeouts | `src/service/http/` | Service idle timeout 180 s; event stream exempt, with a keep-alive message every 20 s |
| Dex deployment | `deploy/dex/` | One OpenID Connect issuer; GitHub and Discord connectors; management interface and database private; connector IDs and issuer address match recorded launch values |
| Invitations | `src/service/auth/invitations.ts`, `deploy/` | Account creation requires an invitation; each code works once; until the release in sprint 24 nobody can create an account or start generation without one |
| Sessions | `src/service/auth/sessions.ts` | Session cookie only in the browser; HttpOnly, SameSite, Secure, unreadable by scripts; new session ID at sign-in; idle and absolute expiry; server-side deletion at sign-out; event stream closes when the session ends |
| Account linking and merging | `src/service/auth/linking.ts` | Linking completes only after confirmation in the session that started it, and works when the callback receives no session cookie; linking needs both logins; matching email addresses alone never link; merging needs both logins and explicit confirmation |
| Authorization | `src/service/auth/authorize.ts` | Every product, edit, event stream, export, delete and stream is checked against the signed-in user and the named world, before any cache lookup on the service; a missing world and an inaccessible one return the same "not found" |
| World deletion | `src/service/auth/delete.ts`, `src/service/persistence/tombstones.ts` | Owner-only; a tombstone answers like an inaccessible world and still counts against the world cap; a resent edit or a stale client cannot reopen the world while the service runs. The tombstone is in-memory v0: that it *outlives* the 30-day retry window, and when it is purged, needs the durable store and is sprint 21's work |
| Response cache headers | `src/service/http/` | Every world-scoped response carries `Cache-Control: private, no-store`; only planet-scoped, unedited products may be cached privately for longer; no shared or CDN cache in the prototype |
| Browser edit queue | `src/client/edits/queue.ts` | Unconfirmed edits are kept in browser storage, by user and world, from before they are sent until the outcome arrives, so a sign-in redirect or a crash does not lose them; resend with the same ID on timeout or proxy error; at most 8 edits awaiting an answer; never sent for a different user; warn before sign-out if any remain |
| Cross-site protection | `src/service/http/` | Cross-site POSTs rejected; login redirects return only to addresses within the application |
| Limits | `src/service/limits/` | Queue length, request rate, concurrent jobs, world count and stored bytes per user; 8 refinement jobs at once, 1 world creation at a time, 5 worlds; edit size, position and reach checks, with a reach of at most 8 bricks per operation; a per-user egress budget of 2 GB per hour sustained with bursts to 9 GB; anonymous requests never start generation |
| Local development mode | `src/service/` | A fixed development user is allowed only on the loopback address; startup fails if sign-in is disabled on any other address |
| Discord sign-in test | `tests/auth/discord.test.ts`, `docs/reviews/discord-signin.md` | A real Discord login is executed and recorded early, alongside 3a, because Discord's responses may not suit Dex's generic connector |
| Fallback note | `docs/decisions/0003-transport.md` | Records how HTTP/3 is verified, and the fallback if Bun's experimental HTTP/3 proves faulty: the proxy speaks HTTP/3 and Bun receives HTTP/1.1 |

From sprint 05, for the choice of host: with 8 refinement jobs at once on an x64 machine of two cores (four logical CPUs), sub-basin jobs missed the 500 ms limit. Choose a machine with as many cores as workers, eight for the per-user cap ([decision 0002](../docs/decisions/0002-planet-size.md)).

## Acceptance

- The hosted service reproduces the 3a hashes.
- Traffic uses HTTP/3 and still works with UDP blocked.
- An idle event stream stays open, and edits sent after a pause succeed.
- Nobody without an invitation can create an account or start generation.
- A second user cannot read or edit the world.
- A deleted world cannot be read, edited, exported, streamed or detected by ID.
- An unconfirmed edit survives a sign-in redirect, because it is already in browser storage before it is sent.

## Numbers

- None estimated or confirmed here. Idle timeouts and per-user caps are implemented here; they are estimated in sprint 09 and confirmed in sprints 09 and 23.

## Out of scope

- The 3b exit verification suite (sprint 09).
- Durable edits: transactions, world-head persistence, retry records, compaction, epochs and durable tombstones (sprint 21). The queue and the ID lookup exist from here on; durability does not.
- Multi-region routing, leases and replication (sprints 25 and 26).
