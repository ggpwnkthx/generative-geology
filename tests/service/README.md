# service

The service over HTTP: health, job submission, the worker pool, and the deployable bundle.

`deployment-live.ts` is a script, not a test: it runs the proxy and Dex configuration of `deploy/` in
front of the built service and needs downloaded programs. See `deploy/README.md`, "Repeat the local run".
