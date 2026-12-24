# Service

The authoritative Bun generation service. In this sprint it is a skeleton: an HTTP server with a
health endpoint and a worker pool that runs one kind of job and returns its result.

```
bun run dev                    # from the repository root: the service and the viewer together
bun run dev:service            # http://127.0.0.1:8787, restarts on change
curl http://127.0.0.1:8787/health
curl -X POST http://127.0.0.1:8787/jobs -H 'content-type: application/json' \
  -d '{"kind":"placeholder.checksum","samples":1000}'
```

Configuration comes from the environment: `PGS_HOST`, `PGS_PORT`, `PGS_WORKERS`, `PGS_MAX_QUEUE`.
The host must be a loopback address. Sign-in arrives in sprint 08, and until then a
non-loopback address is refused at startup rather than served without authorization.

## Layout

| Path | What it holds |
|---|---|
| `main.ts` | Entry point: reads the configuration, starts the server, stops it on a signal |
| `config.ts` | Configuration and the loopback guard |
| `http/` | Routing, `GET /health`, `POST /jobs` |
| `workers/` | The pool, the worker body, the job handlers and the messages between them |

Planned directories from BUILD_PLAN.md appear as their sprint lands: `auth/`, `limits/` (08),
`jobs/`, `cache/` (03, 12), `persistence/`, `edits/` (03, 21), `metrics/` (03), `regions/` (25),
`generators/` (10, 24).
