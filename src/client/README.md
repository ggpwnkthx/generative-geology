# Client

The browser client. It speaks the protocol, verifies what it receives, caches it and reports what
that cost — and it generates nothing (BUILD_PLAN.md, "When the client may generate").

| Path | What it holds |
|---|---|
| `requests/client.ts` | `ProductClient`: connect, fetch a product, post an edit, open the stream, and the statistics the overlay shows |
| `requests/events.ts` | The event stream, read over `fetch` and a body reader |
| `requests/cache.ts` | The bounded cache of verified products |
| `requests/timing.ts` | The queue / generation / transfer / upload split, and its percentiles |

## What it trusts

Three checks stand between the network and the screen:

- a product is accepted only when its bytes hash to the hash the service reported;
- the key the service echoes must be the key that was asked for;
- the product's own identity must match the reference that was requested.

A mismatch throws. Nothing unverified is drawn.

An edit is posted with `x-planet-request: 1`, which a page on another site cannot add; the service refuses
a change without it when sign-in is configured.

## What it caches

A planet-scoped key means "this product is unedited", and only the edited-product index can say
that. Until a stream snapshot has delivered the index, the client asks the service for every product
instead of serving an unedited one from its own cache — because the service answers a stale key with
the current revision rather than the product, which is what keeps a stale index from ever showing
wrong terrain. A world-scoped key names one revision and is immutable for it, so it is always
servable from the cache.

When the client learns that a product's revision changed — from an edit response or a revision
event — it drops that product from the cache under every key but its current one. The two can arrive
out of order, so the newest revision the client has heard of stands. A stream's snapshot is taken as
it is, and so is a stale-key answer, unless the client has learned something newer since it asked.

## What it measures

Every fetch is split into queue, generation, transfer and upload. The first two come from the
service's `Server-Timing` header, the third is the rest of the round trip, and the fourth is
reported by whoever draws: `recordUpload` amends the timing the fetch already recorded, so one fetch
stays one sample. `ProductTimings` reduces them to the cold and warm p50/p95 the overlay shows, for
the whole fetch and for each of the four parts.
