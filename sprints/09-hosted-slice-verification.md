# Sprint 09 — Hosted slice verification (milestone 3b exit)

**Milestone:** 3b · **Depends on:** 07, 08 · **Unblocks:** 10, 21 · **Status:** not started

## Goal

Every milestone 3b exit item is a named test or a recorded check against the hosted service, and the security checklist items that apply so far are green.

## Deliverables

| Artifact | Path | Done when |
|---|---|---|
| World isolation test | `tests/service/world-isolation.test.ts` | Two worlds with the same seed and the same edit revision but different edits never receive each other's products; the two key types carry distinct prefixes |
| Access test | `tests/auth/access.test.ts` | Another user's world cannot be read, edited, exported, streamed, deleted or detected by ID |
| Deletion test | `tests/auth/delete.test.ts` | A deleted world answers like an inaccessible one, still counts against the world cap, and cannot be resurrected by a resent edit or a stale client while the service is running. That the tombstone *outlives* the retry window needs the durable store and is sprint 21's test |
| Browser-cache test | `tests/auth/browser-cache.test.ts` | A product fetched as one user is never served to another on the same browser profile: world-scoped responses carry `private, no-store`, and a warm-cache fetch as a second user gets nothing from the first user's cache |
| Token test | `tests/auth/tokens.test.ts` | Altered state, nonce, issuer, audience and signature, and expired tokens, are all rejected |
| Linking tests | `tests/auth/linking.test.ts` | Linking works with the strict session cookie and when the callback receives no cookie; merging needs both logins |
| Invitation test | `tests/auth/invitations.test.ts` | No account and no generation without an invitation; each code works once |
| Provider test | `tests/auth/providers.test.ts` | GitHub and Discord sign-in both work for accounts with no public email or display name |
| Dig ordering test | `tests/service/dig-ordering.test.ts` | Continuous digging with added delay and out-of-order arrival applies every edit once and in order; a lost answer is resent with the same ID and applies once; rejecting one edit also rejects those chained after it; an unconfirmed edit survives a sign-in redirect |
| Idle stream test | `tests/service/idle-stream.test.ts` | An idle event stream stays open past both idle timeouts, and edits after the pause succeed |
| Dex-down test | `tests/auth/dex-down.test.ts` | Stopping Dex leaves existing sessions working; only new sign-ins fail |
| Transport test | `tests/service/transport.test.ts` | Traffic uses HTTP/3; with UDP blocked it falls back to HTTP/2, and the same product requests, edits and event stream behave identically over HTTP/3, HTTP/2 and HTTP/1.1 |
| Security checklist | `docs/security-checklist.md` | Every item in `research/04-hosting-and-identity.md` that applies so far has a test or a documented check, and passes |
| Cost record | `docs/cost-per-user-hour.md` | Measured cost per active user-hour, per idle-connected hour, per world creation and per month on the hosted setup, each against its ceiling in the numbers table, with the provider's price list beside it; a breach names which cap is wrong |
| Numbers update | `docs/numbers.md` | Reference connection, idle timeouts, per-user caps and cost per user-hour confirmed or revised; frame time, patch latency, edit latency, maximum edit reach, rebuilt-products radius and continuous digging estimated |

## Acceptance

All milestone 3b exit items pass: hosted service reproduces 3a hashes; HTTP/3 with UDP blocked; idle stream and post-pause edits; invitation gate; second-user isolation; same-seed world isolation; deleted world unreadable, undetectable and unresurrectable while the service runs; linking with the strict cookie; ordered single application of edits under delay, reordering and resend; chained rejection; Dex-down survival; applicable security checklist items; cost per user-hour recorded against the stated ceiling; 3b numbers confirmed or revised *(BUILD_PLAN 3b)*.

What this sprint does **not** yet prove: that a confirmed edit survives a service crash, a database loss or a restart, and that a tombstone outlives the edit retry window. Both need the durable store in sprint 21, and the acceptance above is worded to claim only what holds here — no edit is lost or duplicated in transit, and no deleted world can be reopened while the service is running.

## Numbers

- Confirms: `Reference connection`, `Idle timeouts`.
- Estimates: `Frame time`, `Patch request to drawable`, `Edit to updated mesh`, `Maximum edit reach`, `Rebuilt-products radius`, `Continuous digging`, `Per-user caps`, `Per-user egress budget`, `Cost per active user-hour, marginal`, `Cost per user-hour at the caps`, `Cost per idle-connected hour`, `Cost per world creation`, `Fixed infrastructure`.
- The cost rows are estimated here by replacing the price assumptions in `docs/numbers.md` with the provider's real price list and the measured workload; the ceilings stay as the project owner set them, and a breach is reported, not absorbed.

## Out of scope

- The contract freeze itself (sprint 10), which needs both 3a and 3b to have passed.
- The remaining security checklist items that only apply at release (sprint 23).
