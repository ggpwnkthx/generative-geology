# service

The service over HTTP: health, job submission, the worker pool, and the deployable bundle.

The services here serve the hand-written slice. `digging.ts` has the places they dig, in the open sea, where
nothing has to be refined and an edit takes milliseconds; tests that are about the slice's ground dig its
tunnels.

`revisions.test.ts` holds the store to the rules by which an edit gives products new keys, and `edit-keys.test.ts`
the index of a running service to what the core generates before and after a dig.

`two-instances.test.ts` compares two service processes that share no data. `instance.ts` is what each of them is
put through; its `export` and `compare` are what the CI job `two-instances` runs to compare x64 with ARM64, which
one machine cannot. `player.ts` uses a service over HTTP alone.

`edit-jobs.test.ts` is about edits that take long, and `generator.test.ts` about refinements.

`limits.test.ts` tests the limits by themselves, on a clock the test moves. The same limits with several
users over HTTP are in `../auth/limits.test.ts`, because users need sign-in.

`deployment-live.ts` is a script, not a test: it runs the proxy and Dex configuration of `deploy/` in
front of the built service and needs downloaded programs. See `deploy/README.md`, "Repeat the local run".
