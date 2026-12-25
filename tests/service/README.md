# service

The service over HTTP: health, job submission, the worker pool, and the deployable bundle.

The services here serve the hand-written slice. `digging.ts` has the places they dig, in the open sea, where
nothing has to be refined and an edit takes milliseconds; tests that are about the slice's ground dig its
tunnels.

`revisions.test.ts` holds the read sets against what the core generates before and after a dig.
`edit-jobs.test.ts` is about edits that take long, and `generator.test.ts` about refinements.

`limits.test.ts` tests the limits by themselves, on a clock the test moves. The same limits with several
users over HTTP are in `../auth/limits.test.ts`, because users need sign-in.

`deployment-live.ts` is a script, not a test: it runs the proxy and Dex configuration of `deploy/` in
front of the built service and needs downloaded programs. See `deploy/README.md`, "Repeat the local run".
