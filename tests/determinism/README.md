# determinism

Seed normalization and order independence: the same input gives the same bytes whatever the runtime, the request
order or the cache state. `surface-order.test.ts` holds patches, points and refinement jobs to that;
`volume-order.test.ts` does the same for bricks, digs and volume samples.
`lattice-hash.test.ts` tests the hash under the noise.
