# Service

The authoritative Bun generation service. It serves the protocol of sprint 03 — worlds, products,
edits and the event stream — over HTTP, on a worker pool that calls the core for every product and
every edit.

```
bun run dev                    # from the repository root: the service and the viewer together
bun run dev:service            # http://127.0.0.1:8787, restarts on change
curl http://127.0.0.1:8787/health
curl -X POST http://127.0.0.1:8787/worlds -H 'content-type: application/json' \
  -d '{"protocolVersion":"1","seed":"a seed","profile":"dev"}'
curl -G http://127.0.0.1:8787/products --data-urlencode 'key=p:<planetId>:patch:0.2.0.0:height+material' \
  -H 'x-world-id: <worldId>'
curl -X POST http://127.0.0.1:8787/edits -H 'content-type: application/json' \
  -d '{"protocolVersion":"1","worldId":"<id>","editId":"e1","schemaVersion":2,
       "predecessor":{"kind":"revision","revision":{"epoch":0,"sequence":0}},
       "operation":{"kind":"dig","centre":{"x":5775524,"y":-1894652,"z":-1894652},"radiusMeters":4}}'
curl 'http://127.0.0.1:8787/worlds/<worldId>/cavities?cell=0.12.0.0'
curl -N 'http://127.0.0.1:8787/events?worldId=<worldId>'
```

Configuration comes from the environment: `PGS_HOST`, `PGS_PORT`, `PGS_WORKERS`, `PGS_MAX_QUEUE`,
and what the next sections name.

## The planet it serves

| Variable | What it is |
|---|---|
| `PGS_PLANET_DATA` | A directory with a `snapshot.json` and a `drainage.json`. Worlds of the profile the snapshot names are on that planet, whatever their seed. `bun run dev` and `dev:service` name `tests/fixtures/slice`, the hand-written slice |
| `PGS_WORLD_FILE` | A file the worlds are kept in between runs. Without it they last as long as the service runs |

The planet is data, not code: it is read and checked once at startup, handed to the workers, and is not
in the bundle. A world of a profile without data can be created, but its products, edits and cavities
answer 501. That is not a 400, because the browser drops an edit for good after one of those. Making a
planet from a seed is sprint 10's.

The world file is for development and fixtures, not the durable store of sprints 21 and 22. It holds the
worlds with their owners, the edits with what each changed, the fluid bodies, the rejections and the
tombstones. The index is rebuilt from the edits, and products and refinements are generated again. It is
written whole, under another name and then renamed, about a second after a change, at once before a
deletion is answered, and when the service stops; so a crash can lose the last second. Everything in it
is checked when it is read. If anything is wrong, or the planet data is not what the worlds were made
with, the service does not start and leaves the file alone.

## Who may use it

Without sign-in configured, everyone is one fixed development user, and the service starts on a
loopback address only. Sign-in is configured as a whole; half of it is refused at startup.

| Variable | What it is |
|---|---|
| `PGS_OIDC_ISSUER` | The OpenID Connect issuer, exactly as its tokens name it |
| `PGS_OIDC_CLIENT_ID` | This service's client there; `planet-service` by default |
| `PGS_OIDC_CLIENT_SECRET` | Its secret |
| `PGS_PUBLIC_ORIGIN` | The origin browsers see, like `https://play.example.com`. The callback registered with the issuer is this plus `/auth/callback` |
| `PGS_PROXY_ADDRESSES` | IP addresses, separated by commas. When set, every other peer is refused, `/health` included, and `X-Forwarded-For` is believed from these only. Required to listen beyond loopback |
| `PGS_OPERATOR_SOCKET` | Path of a Unix socket on which invitations are created. Without it nobody new can sign in |

Creating an account needs an invitation. An operator creates one, on the machine or in the container
the service runs in and as the same account, and the code is printed in their terminal only:

```
PGS_OPERATOR_SOCKET=/run/planet/operator.sock bun src/service/main.ts invite [hours]
```

Every request that changes something must carry `x-planet-request: 1` and the public origin as its
`Origin`. Every world-scoped request goes through `authorize(user, worldId)` before anything looks at
the index or a cache, and a world that is missing, someone else's or deleted gives the same answer.

| Endpoint | What it answers |
|---|---|
| `GET /auth/session` | `{userId}`, or 401 |
| `GET /auth/login?returnTo=/path` | Sends the browser to the issuer |
| `POST /auth/login` `{invitation, returnTo}` | `{redirect}`: where to send the browser. The code never goes in an address |
| `GET /auth/callback` | Where the issuer sends the browser back to |
| `POST /auth/logout` | Ends the session and closes its streams |
| `GET /auth/logins`, `POST /auth/logins/remove` `{issuer, subject}` | The account's logins; the last cannot be removed |
| `POST /auth/link` `{returnTo}` | `{redirect}`: signs in with a second login. Needs a sign-in in the last 10 minutes |
| `GET /auth/link` | What is offered: `{action, offer, connector, worlds, deletedWorlds, logins}`, with `action` `link`, `merge` or `already-linked` |
| `POST /auth/link/confirm` `{action, offer}` | Does it; 409 if the offer has changed since it was shown |
| `POST /auth/link/cancel` | Forgets it |

Accounts, sessions and invitations are in memory until sprint 21: a restart loses them.

## Limits

Every signed-in user has an allowance of their own (`limits/`), and nobody's use shows in, or takes
from, anyone else's. Each value can be changed with a variable.

| `PGS_LIMIT_…` | Default | What it limits |
|---|---|---|
| `REQUESTS_PER_SECOND`, `REQUEST_BURST` | 100, 1,000 | Requests, apart from `/auth/` and `/health` |
| `CONCURRENT_JOBS` | 8 | Generation jobs at once |
| `QUEUED_REQUESTS` | 128 | Requests waiting for one of those jobs |
| `EDITS_IN_FLIGHT` | 8 | Edits awaiting an answer |
| `EDIT_WORK_PER_SECOND`, `EDIT_WORK_BURST` | 160, 128 | Bricks the edits change, one to eight each |
| `EDIT_BYTES` | 16,384 | The body of one edit |
| `WORLD_CREATIONS` | 1 | World creations at once |
| `WORLDS` | 5 | Worlds, with deleted ones that are not purged. Not limited without sign-in, unless it is set |
| `STORED_BYTES` | 256,000,000 | An estimate of what is kept for the user's worlds: seeds, edits, and 64 bytes for each brick and patch an edit changed |
| `EGRESS_BYTES_PER_HOUR`, `EGRESS_BURST_BYTES` | 2 GB, 9 GB | Bytes of products, edit answers and events |
| `LOGINS_PER_MINUTE`, `LOGIN_BURST` | 10, 20 | Sign-ins and links started from one address, or one IPv6 /64 |

`docs/numbers.md` fixes the jobs, creations, worlds, egress and edits in flight. The others are
starting points.

- **What a refusal means.** 429 with `Retry-After`: nothing was done, no outcome was recorded, and the
  same request, with the same edit ID, may succeed later. 400 and 413 are only for an edit that can
  never be applied — malformed, too large, changing more than `maxEditReachBricks` bricks or off the
  brick lattice — because the browser drops such an edit and all that follow it. 426 is for an edit of a
  protocol or schema version this service does not know: the browser keeps it, says that the page is out
  of date and sends it again from a newer page. What only the world as it is forbids is not a refusal but
  an outcome, `rejected`, and is recorded.
- **An edit that was decided before** gets its outcome, whatever the version, the size or the operation of
  the copy that asks, and whatever today's limits are, egress included: an earlier build may have applied
  it. Only being signed in, the request rate and `authorize` come first, so an edit ID says nothing about
  a world that is not the user's. The body must still be JSON of at most 64 KiB with both IDs in it.
- **When they are asked.** The request rate comes right after the session, before anything is read or
  looked up, and is the same whichever world is named. Everything else comes after `authorize` and
  before generation.
- **What a shared job counts as.** One slot of every user waiting for it, however many of that user's
  requests are; the slot is free when the last of them ends, even if the job goes on for somebody
  else. Every further request of the user counts as waiting. A product in the cache needs no slot.
- **Edits.** Once an edit is decided it is answered: its rebuilt products use the user's slots, in
  front of what else is waiting, and are never refused.
- **Edit work.** Digging makes ten edits a second with eight in flight, each of at most 8 bricks: 80
  bricks a second and 64 at once. The limits are twice that. The largest dig gives 64 bricks and up to a
  dozen patches a new key, and all of them come with the answer.
- **Egress.** The size of an answer is known only when it exists, so a request is let in while the
  budget is not used up, and what it goes over is owed. An open stream stays open. The small answers
  about worlds, and errors, are not counted; the request rate bounds them.
- **Addresses.** They come from `clientAddress`, so the proxy must be in `PGS_PROXY_ADDRESSES`. Without
  it all clients behind it count as one.

## What the endpoints do

| Endpoint | What it answers |
|---|---|
| `GET /health` | Liveness. Without sign-in also the self-test, the pool and cache, and whether the debug modes may be used; with it, the last and the number of workers for someone signed in, and nothing more for anyone else |
| `POST /worlds` | A world from seed text and a profile; the seed is normalized here, once |
| `GET /worlds/:id` | The descriptor, the profile label and the head |
| `DELETE /worlds/:id` | 204: the world is gone and its streams close; it still counts towards the owner's total |
| `GET /worlds/:id/export` | The refusal: 403 for a `dev` world, 501 until sprint 21 |
| `GET /worlds/:id/cavities?cell=…` | The bricks natural cavities may open under a surface cell, `<face>.<level>.<x>.<y>`. With the edited bricks of the index these are all the bricks there is anything to see in |
| `GET /products?key=…` | One patch, brick or feature set by key, with its content hash; a stale key answers 409 and the current one |
| `POST /edits` | One edit: the outcome, the new revision, the index changes and the rebuilt products near it; for one decided before, the recorded outcome alone |
| `GET /events?worldId=…` | One long-lived stream: the snapshot, then live updates, then keep-alives; the idle timeout does not apply to it |
| `POST /jobs` | The placeholder checksum job the skeleton ran |

## How things are generated

- **Everything that takes time is a job in the pool**, edits included: `applyEdit` can take most of a
  second, when a dig opens a large cavity. The thread that answers only decides what is asked for.
- **Edits of one world are worked out one at a time**, in order. Those chained to one that is running
  wait for it, however long it takes; other worlds do not. If the world is deleted meanwhile, what comes
  of the edit is dropped.
- **Refinements are jobs of their own.** A job that needs one that is missing says so, the missing ones
  are made side by side, once for everybody who waits, and the job is sent again. They are kept up to
  256 MiB, in memory the workers read without copying.
- **A product's key and its cache entry differ.** The key changes with any edit in the brick or its
  halo, for what is built from both. The bytes change only with an edit to the brick itself, and that is
  what the cache goes by; so a dig generates one to eight bricks and not the 64 it re-keys.
- **What a product reads.** A brick product: its brick and the 26 around it, rock and fluid. A patch: the
  ground at its own samples, which only an opening changes. A feature set: no edit.
- **Products are kept and sent compressed** with gzip; a brick of 320 kB takes 0.4 to 12 kB. The products
  in the answer to an edit are too: `bytes` is the base64 of the gzip. The hash is of the plain bytes.

Measured on 16 cores, with a new service each time:

| Asked of the slice, cold | 15 workers | 3 workers |
|---|---|---|
| One level 17 patch, with the domain and the sub-basin it needs | 0.61 s | 0.64 s |
| The patches around a place at every level, 3 × 3 each: 101 patches, 20 refinements | 2.0 s | 2.2 s |
| All 122 bricks with caves | 1.7 s | 2.1 s |

Digging at ten edits a second, from the request to the answer with every product it changed, 15 workers:

| Digs | Half within | 95% within | Longest |
|---|---|---|---|
| The slice's edge tunnel, 72 | 12 ms | 0.8 s | 1.0 s |
| Its joining shaft, 25, which opens a flooded cavity | 34 ms | 0.7 s | 0.8 s |
| 60 as large as they can be | 61 ms | 0.2 s | 0.25 s |

The long ones are the first in a place, which wait for its refinements, and those behind them.

## Layout

| Path | What it holds |
|---|---|
| `main.ts` | Entry point: reads the configuration, starts the server, stops it on a signal |
| `config.ts` | Configuration, and the addresses the service agrees to listen on |
| `http/` | Routing, what is checked about every request, and one module per endpoint |
| `auth/` | Sign-in, accounts, sessions, invitations, linking, and who may reach a world |
| `limits/` | What each user, and each address before sign-in, may use |
| `planets.ts` | Reading the planet data |
| `persistence/` | Tombstones, and the file worlds are kept in between runs, until sprint 21 |
| `edits/` | The world store, the read sets that decide a product's revision, and the edited-product index |
| `jobs/` | Generation: what a worker does for a product, an edit or a refinement, and the main thread's side of it with the refinement cache and the shared-job registry |
| `products/` | The bounded product cache, and the service that joins it with the jobs |
| `events/` | The hub that carries world and job changes to open streams |
| `workers/` | The pool, the worker's entry, and the messages between them. The entry stays where the bundler looks for it |

`edits/` is in memory on purpose: the key algebra is exercised before it is frozen, and sprints 20
and 21 replace the store, not the semantics.

Planned directories from BUILD_PLAN.md appear as their sprint lands:
`metrics/` (23), `regions/` (25), `generators/` (10, 24).
