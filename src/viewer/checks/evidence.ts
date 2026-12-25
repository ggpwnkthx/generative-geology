// What proves each acceptance item.
//
// An item is named by the words it starts with, so rewording an item in a sprint file breaks the
// link loudly: tests/viewer/checks.test.ts fails when an entry matches no item, or when a complete
// sprint has an item with no entry. Closing a sprint therefore means adding its entries here.

export type Evidence = {
  /** The start of the acceptance item, as `plan.ts` reads it. */
  readonly item: string;
  /** Checks this page runs, by id; see browser.ts. */
  readonly page?: readonly string[];
  /** Test files whose every test must pass. */
  readonly tests?: readonly string[];
  /** Repository commands that must succeed; see tools/checks/host.ts. */
  readonly gates?: readonly string[];
  /** What none of the above can show from this machine. */
  readonly limit?: string;
};

export const EVIDENCE: Readonly<Record<string, readonly Evidence[]>> = {
  '01': [
    {
      item: 'Typecheck, lint, build and tests pass',
      gates: ['typecheck', 'lint', 'build', 'test'],
      limit: 'run on this machine only; CI covers the other architecture',
    },
    {item: 'The core package has no platform dependency', page: ['self-test'], tests: ['tests/contracts/core-platform.test.ts']},
    {item: 'Reference hardware is recorded', limit: 'a written record, docs/reference-hardware.md; read it to check it'},
    {item: 'docs/numbers.md is the only hand-edited', gates: ['numbers'], tests: ['tests/tools/numbers-sync.test.ts']},
    {item: 'The sprint-numbers check passes', gates: ['numbers'], tests: ['tests/tools/numbers-sync.test.ts']},
    {item: 'A new contributor can run', page: ['service', 'world'], tests: ['tests/service/service-smoke.test.ts']},
  ],
  '02': [
    {
      item: 'Kernel hashes match on every tested runtime',
      page: ['self-test', 'runtime-rows'],
      tests: ['tests/cross-runtime/cross-runtime.test.ts'],
      limit: 'compares this browser with Bun here; CI covers the other browsers and ARM64',
    },
    {item: 'The lint rule rejects each forbidden operation', tests: ['tests/numerics/lint-rule.test.ts']},
    {item: 'The lint rule rejects every Math member', tests: ['tests/numerics/lint-rule.test.ts']},
    {item: 'No kernel function returns -0', page: ['kernel-zero'], tests: ['tests/numerics/kernel.test.ts']},
    {
      item: "The kernel's speed is measured",
      limit: 'a written decision, docs/decisions/0001-kernel-implementation.md; read it to check it',
    },
    {item: 'Indexed randomness produces the same value', page: ['random-order'], tests: ['tests/determinism/random.test.ts']},
    {item: 'Results do not depend on collection', page: ['reduce-order'], tests: ['tests/determinism/reduce-sort.test.ts']},
    {item: 'A runtime that fails the startup self-test', page: ['self-test-refuses'], tests: ['tests/numerics/selftest.test.ts']},
  ],
  '03': [
    {
      item: 'Encoding round-trips and rejects NaN',
      page: ['encoding', 'runtime-rows'],
      tests: ['tests/contracts/encoding.test.ts', 'tests/contracts/hash.test.ts'],
    },
    {
      item: 'A product can be requested, hashed and drawn',
      page: ['world', 'volume'],
      tests: ['tests/service/products.test.ts', 'tests/client/requests.test.ts'],
    },
    {item: 'A retried edit with a known ID', page: ['edit-retry'], tests: ['tests/service/edits.test.ts']},
    {item: 'A dig gives new keys only', page: ['dig-keys'], tests: ['tests/service/revisions.test.ts']},
    {
      item: 'A dev world and a release world',
      page: ['profiles'],
      tests: ['tests/contracts/parameters.test.ts', 'tests/service/worlds.test.ts'],
    },
    {
      item: 'The overlay reports the latency split',
      page: ['overlay', 'camera-paths'],
      tests: ['tests/viewer/overlay.test.ts', 'tests/traces/camera-paths.test.ts'],
    },
    {item: 'The protocol layer behaves identically', page: ['stream'], tests: ['tests/service/events.test.ts']},
  ],
  '04': [
    {
      item: 'Round-trip, cell-area, edge/corner ownership',
      page: ['partition-round-trip', 'partition-areas', 'partition-neighbors', 'globe', 'runtime-rows'],
      tests: [
        'tests/partition/qsc.test.ts',
        'tests/partition/quadtree.test.ts',
        'tests/partition/neighbors.test.ts',
        'tests/viewer/partition.test.ts',
      ],
      limit: 'compares this browser with Bun here; the other browsers and ARM64 are left to CI',
    },
    {
      item: 'The smooth test surface shows no shading',
      page: ['partition-creases'],
      tests: ['tests/partition/crease.test.ts', 'tests/partition/geometry.test.ts'],
    },
    {
      item: 'Brick IDs survive packing',
      page: ['brick-ids'],
      tests: ['tests/partition/bricks.test.ts', 'tests/partition/ids.test.ts'],
    },
    {
      item: 'A point on a shared edge or corner',
      page: ['partition-shared-points'],
      tests: ['tests/partition/edge-agreement.test.ts'],
    },
    {
      item: 'Nothing in this sprint reads a clock',
      gates: ['lint'],
      tests: ['tests/contracts/core-platform.test.ts', 'tests/viewer/partition.test.ts'],
    },
  ],
  '05': [
    {item: 'Estimated world-creation time', limit: 'a written decision, docs/decisions/0002-planet-size.md; read it to check it'},
    {item: 'The projected cost of one domain', limit: 'a written decision, docs/decisions/0002-planet-size.md; read it to check it'},
    {item: 'If 500,000 misses a limit', limit: 'a written decision, docs/decisions/0002-planet-size.md; read it to check it'},
    {item: 'If the refinement loops miss', limit: 'a written decision, docs/decisions/0002-planet-size.md; read it to check it'},
    {item: 'The decision is made now', limit: 'a written decision, docs/decisions/0002-planet-size.md; read it to check it'},
    {item: 'The spike directories are removed', limit: 'spikes/ is deleted and ignored by git; look for it to check it'},
  ],
  '06': [
    {
      item: 'The slice generates and draws locally',
      page: ['world', 'globe', 'slice-cut-offs', 'slice-caves'],
      tests: ['tests/viewer/streaming.test.ts', 'tests/service/products.test.ts'],
    },
    {item: 'Every stage declares an amplitude limit', tests: ['tests/terrain/stages.test.ts']},
    {
      item: 'The cave and the flooded cavity come from',
      page: ['slice-caves'],
      tests: ['tests/geology/slice.test.ts', 'tests/deposits/caves.test.ts', 'tests/terrain/slice-fixture.test.ts'],
    },
    {
      item: 'The reloaded tunnel is unchanged',
      page: ['viewer-dig'],
      tests: ['tests/persistence/restart.test.ts'],
      limit: 'the page digs a tunnel and draws it; the restart is the test file, and `bun run demo:06`',
    },
    {item: 'The fixture is small enough to regenerate', tests: ['tests/terrain/slice-fixture.test.ts']},
    {
      item: "The fixture's dev parameters match",
      tests: ['tests/terrain/slice-fixture.test.ts', 'tests/drainage/refinement.test.ts'],
    },
  ],
  '07': [
    {
      item: 'cross-runtime hashes',
      page: ['runtime-rows'],
      tests: ['tests/cross-runtime/slice-hashes.test.ts'],
      limit: 'compares Bun, Node and this browser here; CI covers ARM64 and the other browsers',
    },
    {item: 'cache-independent patch hashes', tests: ['tests/determinism/cache-independence.test.ts']},
    {item: 'unchanged reloaded tunnel', tests: ['tests/persistence/restart.test.ts']},
    {item: 'edit key locality', page: ['dig-keys'], tests: ['tests/service/edit-keys.test.ts']},
    {item: 'order-independent domain joins', tests: ['tests/drainage/domain-join.test.ts']},
    {item: 'no seams at shoreline', page: ['slice-cut-offs'], tests: ['tests/drainage/seams.test.ts']},
    {
      item: 'identical hashes from two instances',
      tests: ['tests/service/two-instances.test.ts'],
      limit: 'compares two instances on this machine; CI compares x64 with ARM64',
    },
    {item: 'fault at its present-day position', tests: ['tests/geology/slice.test.ts']},
    {item: 'matching vein halves', tests: ['tests/geology/slice.test.ts']},
    {item: 'one deposit code', tests: ['tests/geology/slice.test.ts']},
    {item: 'one fluid level after the join', tests: ['tests/geology/slice.test.ts']},
    {
      item: 'numbers confirmed or revised',
      gates: ['numbers'],
      tests: ['tests/terrain/tier-cutoffs.test.ts', 'tests/terrain/slice-fixture.test.ts'],
      limit: 'the measured values are a written record, docs/numbers.md; read it to check it',
    },
  ],
};

/** The evidence for one item, or undefined when nobody has said what proves it. */
export function evidenceFor(sprint: string, item: string): Evidence | undefined {
  return EVIDENCE[sprint]?.find(entry => item.startsWith(entry.item));
}
