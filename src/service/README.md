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

Configuration comes from the environment: `PGS_HOST`, `PGS_PORT`, `PGS_WORKERS`, `PGS_MAX_QUEUE`.
The host must be a loopback address. Sign-in arrives in sprint 08, and until then a
non-loopback address is refused at startup rather than served without authorization.

## What the endpoints do

| Endpoint | What it answers |
|---|---|
| `GET /health` | Liveness, the self-test, the pool and cache, and whether the debug modes may be used |
| `POST /worlds` | A world from seed text and a profile; the seed is normalized here, once |
| `GET /worlds/:id` | The descriptor, the profile label and the head |
| `GET /worlds/:id/export` | The refusal: 403 for a `dev` world, 501 until sprint 21 |
| `GET /products?key=…` | One product by key, with its content hash; a stale key answers 409 and the current one |
| `POST /edits` | One edit: the outcome, the new revision, the index changes and the rebuilt products near it |
| `GET /events?worldId=…` | One long-lived stream: the snapshot, then live updates, then keep-alives; the idle timeout does not apply to it |
| `POST /jobs` | The placeholder checksum job the skeleton ran |

## Layout

| Path | What it holds |
|---|---|
| `main.ts` | Entry point: reads the configuration, starts the server, stops it on a signal |
| `config.ts` | Configuration and the loopback guard |
| `http/` | Routing and one module per endpoint |
| `edits/` | The world store, the read sets that decide a product's revision, and the edited-product index |
| `products/` | The placeholder generator, the bounded cache, the shared-job registry and the service that joins them |
| `events/` | The hub that carries world and job changes to open streams |
| `workers/` | The pool, the worker body, the job handlers and the messages between them |

`edits/` is in memory on purpose: the key algebra is exercised before it is frozen, and sprints 20
and 21 replace the store, not the semantics. The read sets in `edits/dependencies.ts` are the
placeholder geometry of this sprint; sprint 04 replaces that file with the real quadtree and brick
lattice, and nothing above it changes.

Planned directories from BUILD_PLAN.md appear as their sprint lands: `auth/`, `limits/` (08),
`persistence/` (21), `metrics/` (23), `regions/` (25), `generators/` (10, 24).
