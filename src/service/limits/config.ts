// What one user may use, and what one address may start before anyone has signed in.
//
// docs/numbers.md fixes the jobs, world creations, worlds, egress and edits awaiting an answer. The
// other values are starting points chosen here, for sprint 09 to estimate and sprint 23 to confirm.

export type Limits = {
  /** Requests a user may make, sustained and at once. */
  readonly requestsPerSecond: number;
  readonly requestBurst: number;
  /** Generation jobs a user has at once. */
  readonly concurrentJobs: number;
  /** Requests of a user that may wait for one of those jobs. */
  readonly queuedRequests: number;
  /** Edits of a user awaiting an answer. */
  readonly editsInFlight: number;
  /**
   * Products a user's edits may change, sustained and at once.
   *
   * Applying an edit happens on the thread that answers everybody, and takes about 5 µs for each
   * product it may change: 0.2 ms for the smallest dig and 37 ms for the largest.
   */
  readonly editWorkPerSecond: number;
  readonly editWorkBurst: number;
  /** The largest edit, in bytes of its request body. */
  readonly editBytes: number;
  readonly worldCreations: number;
  /** Worlds of a user, with the deleted ones that have not been purged. */
  readonly worlds: number;
  /** Bytes kept for a user's worlds. */
  readonly storedBytes: number;
  /** Bytes sent to a user, sustained and at once. */
  readonly egressBytesPerHour: number;
  readonly egressBurstBytes: number;
  /** Sign-ins and links started from one address, sustained and at once. */
  readonly loginsPerMinute: number;
  readonly loginBurst: number;
};

export const DEFAULT_LIMITS: Limits = {
  // Twenty megabits a second, the most a client downloads while travelling, is about 100 patches.
  requestsPerSecond: 100,
  requestBurst: 1_000,
  concurrentJobs: 8,
  // With the eight that run this holds the 130 jobs of a full circle (BUILD_PLAN.md, "Performance contract").
  queuedRequests: 128,
  editsInFlight: 8,
  // Two digs a second at the full reach of 8 bricks, or forty at a reach of 2; at once, eight at the full reach.
  editWorkPerSecond: 14_000,
  editWorkBurst: 55_000,
  // A fluid body of 256 bricks takes about 13 kB.
  editBytes: 16 * 1024,
  worldCreations: 1,
  worlds: 5,
  storedBytes: 256_000_000,
  egressBytesPerHour: 2_000_000_000,
  egressBurstBytes: 9_000_000_000,
  loginsPerMinute: 10,
  loginBurst: 20,
};

/** The defaults with the given values in place of some, each checked. */
export function resolveLimits(overrides: Partial<Limits> = {}): Limits {
  const limits = {...DEFAULT_LIMITS, ...overrides};
  for (const [name, value] of Object.entries(limits)) {
    const unlimited = name === 'worlds' && value === Number.POSITIVE_INFINITY;
    if (!unlimited && (!Number.isSafeInteger(value) || value < 1)) {
      throw new Error(`the limit ${name} must be a positive integer, got ${value}`);
    }
  }
  return limits;
}
