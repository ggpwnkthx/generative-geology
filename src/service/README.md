# Service

The authoritative Bun generation service. It serves the protocol of sprint 03 — worlds, products,
edits and the event stream — over HTTP, on a worker pool that generates every product.

```
bun run dev                    # from the repository root: the service and the viewer together
bun run dev:service            # http://127.0.0.1:8787, restarts on change
curl http://127.0.0.1:8787/health
curl -X POST http://127.0.0.1:8787/worlds -H 'content-type: application/json' \
  -d '{"protocolVersion":"1","seed":"a seed","profile":"dev"}'
curl -G http://127.0.0.1:8787/products --data-urlencode 'key=p:<planetId>:patch:0.2.0.0:height+material' \
  -H 'x-world-id: <worldId>'
curl -X POST http://127.0.0.1:8787/edits -H 'content-type: application/json' \
  -d '{"protocolVersion":"1","worldId":"<id>","editId":"e1","schemaVersion":1,
       "predecessor":{"kind":"revision","revision":{"epoch":0,"sequence":0}},
       "operation":{"kind":"dig","brick":{"level":0,"i":0,"j":0,"k":0},"reach":1}}'
curl -N 'http://127.0.0.1:8787/events?worldId=<worldId>'
```

Configuration comes from the environment: `PGS_HOST`, `PGS_PORT`, `PGS_WORKERS`, `PGS_MAX_QUEUE`,
and what the next section names.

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

Accounts, sessions, invitations and tombstones are in memory until sprint 21: a restart loses them.

## Limits

Every signed-in user has an allowance of their own (`limits/`), and nobody's use shows in, or takes
from, anyone else's. Each value can be changed with a variable.

| `PGS_LIMIT_…` | Default | What it limits |
|---|---|---|
| `REQUESTS_PER_SECOND`, `REQUEST_BURST` | 100, 1,000 | Requests, apart from `/auth/` and `/health` |
| `CONCURRENT_JOBS` | 8 | Generation jobs at once |
| `QUEUED_REQUESTS` | 128 | Requests waiting for one of those jobs |
| `EDITS_IN_FLIGHT` | 8 | Edits awaiting an answer |
| `EDIT_WORK_PER_SECOND`, `EDIT_WORK_BURST` | 14,000, 55,000 | Products the edits may change: `(2 × reach + 3)³` for a dig, 27 for each brick of a fluid body |
| `EDIT_BYTES` | 16,384 | The body of one edit |
| `WORLD_CREATIONS` | 1 | World creations at once |
| `WORLDS` | 5 | Worlds, with deleted ones that are not purged. Not limited without sign-in, unless it is set |
| `STORED_BYTES` | 256,000,000 | An estimate of what is kept for the user's worlds: seeds, edits, and 64 bytes for each brick an edit changed |
| `EGRESS_BYTES_PER_HOUR`, `EGRESS_BURST_BYTES` | 2 GB, 9 GB | Bytes of products, edit answers and events |
| `LOGINS_PER_MINUTE`, `LOGIN_BURST` | 10, 20 | Sign-ins and links started from one address, or one IPv6 /64 |

`docs/numbers.md` fixes the jobs, creations, worlds, egress and edits in flight. The others are
starting points.

- **What a refusal means.** 429 with `Retry-After`: nothing was done, no outcome was recorded, and the
  same request, with the same edit ID, may succeed later. 400 and 413 are only for an edit that can
  never be applied — malformed, too large, reaching too far or off the brick lattice — because the
  browser drops such an edit and all that follow it.
- **When they are asked.** The request rate comes right after the session, before anything is read or
  looked up, and is the same whichever world is named. Everything else comes after `authorize` and
  before generation.
- **What a shared job counts as.** One slot of every user waiting for it, however many of that user's
  requests are; the slot is free when the last of them ends, even if the job goes on for somebody
  else. Every further request of the user counts as waiting. A product in the cache needs no slot.
- **Edits.** Once an edit is decided it is answered: its rebuilt products use the user's slots, in
  front of what else is waiting, and are never refused.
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
| `GET /products?key=…` | One product by key, with its content hash; a stale key answers 409 and the current one |
| `POST /edits` | One edit: the outcome, the new revision, the index changes and the rebuilt products near it |
| `GET /events?worldId=…` | One long-lived stream: the snapshot, then live updates, then keep-alives; the idle timeout does not apply to it |
| `POST /jobs` | The placeholder checksum job the skeleton ran |

## Layout

| Path | What it holds |
|---|---|
| `main.ts` | Entry point: reads the configuration, starts the server, stops it on a signal |
| `config.ts` | Configuration, and the addresses the service agrees to listen on |
| `http/` | Routing, what is checked about every request, and one module per endpoint |
| `auth/` | Sign-in, accounts, sessions, invitations, linking, and who may reach a world |
| `limits/` | What each user, and each address before sign-in, may use |
| `persistence/` | Tombstones, in memory until sprint 21 |
| `edits/` | The world store, the read sets that decide a product's revision, and the edited-product index |
| `products/` | The placeholder generator, the bounded cache, the shared-job registry and the service that joins them |
| `events/` | The hub that carries world and job changes to open streams |
| `workers/` | The pool, the worker body, the job handlers and the messages between them |

`edits/` is in memory on purpose: the key algebra is exercised before it is frozen, and sprints 20
and 21 replace the store, not the semantics. The read sets in `edits/dependencies.ts` are the
placeholder geometry of this sprint; sprint 04 replaces that file with the real quadtree and brick
lattice, and nothing above it changes.

Planned directories from BUILD_PLAN.md appear as their sprint lands:
`metrics/` (23), `regions/` (25), `generators/` (10, 24).
