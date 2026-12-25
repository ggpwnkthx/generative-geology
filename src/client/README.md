# Client

The browser client. It speaks the protocol, verifies what it receives, caches it and reports what
that cost — and it generates nothing (BUILD_PLAN.md, "When the client may generate").

| Path | What it holds |
|---|---|
| `requests/client.ts` | `ProductClient`: connect, fetch a product, post an edit, open the stream, and the statistics the overlay shows |
| `requests/events.ts` | The event stream, read over `fetch` and a body reader |
| `requests/cache.ts` | The bounded cache of verified products |
| `requests/timing.ts` | The queue / generation / transfer / upload split, and its percentiles |
| `edits/queue.ts` | `EditQueue`: every edit from the dig to its outcome |
| `edits/storage.ts`, `edits/indexeddb.ts` | Where unconfirmed edits wait: the interface, in memory for tests, and in IndexedDB |
| `edits/tabs.ts` | How the tabs of one browser share a queue |
| `edits/transport.ts` | One edit on its way to the service, and what the answer teaches the client |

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

## How it keeps edits

```ts
const storage = new IndexedDbEditStorage();
const queue = await EditQueue.open({
  userId,                                    // from GET /auth/session
  worldId,
  storage,
  tabs: new BrowserTabs(),
  send: editTransport({baseUrl, client}),    // a ProductClient that has connected
  worldRevision: () => client.worldRevision,
  onSettled: settlement => {},               // applied, rejected, refused or expired
  onStateChange: state => {},                // running, signed-out, other-user, out-of-date or blocked
});
await queue.enqueue({kind: 'dig', centre, radiusMeters: 2});
if ((await unconfirmedEdits(storage, userId)) > 0) {
  // warn before signing out
}
```

`enqueue` resolves once the edit is durable, and only then is it sent. It stays stored until its
outcome arrives, so whatever ends the page, the next `open` sends it again under the same id.

- **Order.** Each edit names the one before it. A chain starts from the world revision when nothing
  is unconfirmed, and also when a later edit has been answered before an earlier one: the world is
  then past the earlier one, and naming it would be rejected.
- **Again.** No answer in 10 seconds, a network failure, a 5xx, a 408, 425 or 429, an unreadable
  answer and "predecessor missing" are all sent again, after a wait that doubles from a quarter of a
  second to 30 seconds and ends as soon as any edit is decided. The oldest 8 unconfirmed edits are
  the only ones ever on their way.
- **Rejected.** A rejection takes every edit chained after it. Each is reported, with `after` naming
  the edit it fell with. A 400 or 413 does the same as `refused`: the service recorded nothing, but
  the same edit cannot do better.
- **Out of date.** A 426, or an answer in another protocol version, means that the service has moved on
  from this page. The queue stops as `out-of-date`, keeps every edit, and takes new ones without sending
  them; no sign-in starts it again. It gives up the lock, so another tab sends if it is a newer page. A
  reload is the other way out: the new page sends what is stored, each edit in the schema version it was
  stored in, which the service accepts for at least the 30 days below. An edit that was applied, but whose
  answer was lost just before the queue stopped, is reported by the new page too.
- **Paused.** A 401 pauses until `signedIn(userId)`, or a new page. Any other client error pauses as
  `blocked` and gives nothing up, because "not found" is also how the service answers for a world
  that belongs to someone else.
- **Users.** The storage is asked for one user's edits and has no way to return another's. Opening a
  queue, or `signedIn`, tells the other tabs who is signed in, and theirs stop if they are someone
  else's. A page must open a new queue when its user changes.
- **Tabs.** All tabs add to one chain, each step being one transaction. One tab holds a lock and
  sends for all; when it closes or crashes, the next one takes over. Every tab is told every outcome.
  A tab that crashes between taking an outcome out of the storage and telling the others leaves them
  untold: the edit is gone from their `unconfirmed` and the world itself shows what became of it.
  Without Web Locks every tab sends, which costs duplicate requests and nothing else.
- **Old.** Past 30 days the service may have forgotten an edit's outcome, so it is not sent again. It
  is reported as `expired`, with the edits chained after it, and may or may not be in the world.

Bun has no IndexedDB and no Web Locks. `bun tests/client/edit-storage-browser.ts` runs those parts in
a real browser through Playwright.
