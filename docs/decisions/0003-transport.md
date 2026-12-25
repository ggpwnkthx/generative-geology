# 0003 — Transport: HTTP/3 ends at the proxy, and Bun receives HTTP/1.1

**Date:** 2026-12-25 · **Sprint:** 08 · **Status:** decided; verified on loopback, not yet on a hosted service

## Question

Browsers should reach the service over HTTP/3 and keep working where UDP is blocked. Bun 1.5.0 can
speak HTTP/3 itself. Does it, or does something in front of it?

## Decision

**Caddy 2.11.9 ends HTTP/3, HTTP/2 and HTTP/1.1. Bun receives HTTP/1.1 on a private network.**

The sprint names this as the fallback for the case that Bun's HTTP/3 proves faulty. It is where we
start instead, as research note 04 and the risk table of BUILD_PLAN.md already have it: Bun's
documentation calls its HTTP/3 experimental, and the release that introduced it said not to deploy it
to production. No fault in it was looked for or found here. The last hop is short, so HTTP/1.1 costs
little there, and the service's code does not depend on the version in use.

If Caddy's HTTP/3 proves faulty, remove `h3` from `protocols` in `deploy/proxy/Caddyfile` and restart
it: browsers go on over HTTP/2 without a change to the client. Browsers remember for up to 30 days
that HTTP/3 was offered, and fall back by themselves, as they do when UDP is blocked.

## Settings that matter

| Setting | Why |
|---|---|
| `0rtt off` | Early data can be replayed. Caddy allows it by default |
| `keepalive 60s` to the service, whose own idle timeout is 180 s | The proxy must be the one to close an idle connection. A POST sent as the service closes one fails with a 502 |
| No `flush_interval`, no `response_buffers`, no `encode` for the service | Caddy passes `text/event-stream` on as it arrives without being told |
| No `trusted_proxies` | Without it Caddy discards the `X-Forwarded-*` a client sends and writes its own. `Forwarded` and `X-Real-IP`, which it would pass on, are removed |
| Dex: `lb_try_duration` longer than `health_interval` and `fail_duration` | Otherwise a request made just after Dex comes back is refused although it runs. With a 10 s interval, sign-in failed for up to 10 s after a start; this was found by running it |

## How it is verified

`tests/service/deployment-live.ts` runs the committed Caddyfile in front of the built service on
loopback. It changes the ports, the addresses, the certificate authority and the request log, and
nothing else. On 2026-12-25, with Caddy 2.11.9, Bun 1.5.0 and Chromium 161.0.8219.4 on x64 Linux:

| Claim | Seen |
|---|---|
| HTTP/3, HTTP/2 and HTTP/1.1 each reach the service | Bun's `fetch` was told which to use; the proxy's log names the version it received |
| A browser uses HTTP/3 | Chromium reports `h3` for its requests, the event stream and a POST among them |
| It still works with UDP blocked | On an address where TCP is passed on and UDP is swallowed, Chromium sent 4 QUIC packets that went nowhere and did everything over `h2` |
| An event stream is not buffered, and ends behind the proxy when its page goes | First event in about 100 ms over each version; the connection to the service closed within 5 s |
| An idle event stream stays open | Open after 70 s over HTTP/3, with 3 keep-alive messages. That is longer than Bun's default of 10 s and the proxy's 60 s |
| A POST after a pause succeeds | An edit and 19 jobs at once after pauses of 15, 59.9, 60, 60.1 and 65 s: 100 of 100 answered 200. After 15 s and 59.9 s the kept connections were used again; after 60.1 s and 65 s the proxy had closed all of them |

What this does not show:

- **A public network.** There was no added delay or loss, and no real firewall. Sprint 09 measures that
  on the hosted service; `deploy/README.md`, step 8, is the first check there.
- **Chromium choosing HTTP/3 by itself.** It does so only for a publicly trusted certificate, and this
  one was not, so where UDP was open it was told to use HTTP/3. Where UDP was blocked it was not told.
- **Firefox and Safari.** Neither was run.
- **That 0-RTT is refused on the wire.** The setting reaches Caddy's configuration as
  `"allow_0rtt": false`; no client that sends early data was tried.
- **The race at 60 s under delay.** Research note 04 made it common by adding delay between Caddy and
  Bun, and saw 200 of 200 POSTs succeed with these timeouts. That was not repeated.

`tests/tools/deployment.test.ts` keeps the settings in place without needing Caddy.

## What would reopen this

- Bun dropping the experimental label from HTTP/3.
- Simultaneous players needing frequent position updates, which is when note 04 reconsiders WebTransport.
- A hosting provider whose own load balancer has to end the connection. Then it is the client whose
  forwarded address counts, and `trusted_proxies` has to be decided again.
