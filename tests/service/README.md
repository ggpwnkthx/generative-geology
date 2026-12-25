# service

The service over HTTP: health, job submission, the worker pool, and the deployable bundle.

`limits.test.ts` tests the limits by themselves, on a clock the test moves. The same limits with several
users over HTTP are in `../auth/limits.test.ts`, because users need sign-in.
