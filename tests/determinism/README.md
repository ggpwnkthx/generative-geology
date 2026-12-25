# determinism

Seed normalization and order independence: the same input gives the same bytes whatever the runtime, the request
order or the cache state. `cache-independence.test.ts` holds patches to that: with empty caches and
after everything around is refined, in shuffled orders, and from services with one, two and five workers.
`surface-order.test.ts` is about the points and channels of one request; `volume-order.test.ts` about bricks, digs
and volume samples. That refinements join the same in any order is in `../drainage/domain-join.test.ts`.
`lattice-hash.test.ts` tests the hash under the noise.
