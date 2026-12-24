// SHA-256 for the cross-runtime harness: the core's own implementation.
//
// The harness used to carry a copy of its own, because nothing in a planet depended on SHA-256 and
// the core hashed with its 128-bit function. Sprint 03 made SHA-256 the content hash of a product,
// so there is now exactly one implementation, and every row this harness reports is hashed with
// the same code the service and the client use. A runtime that disagreed with the standard would
// then show up here as well as in tests/contracts/hash.test.ts.
export {contentHash, sha256, sha256Hex} from '../../src/core/index.ts';
