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
  /** Bricks a user's edits may change, sustained and at once: see `DEFAULT_LIMITS`. */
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
  // Continuous digging is 10 digs a second with 8 in flight, each of at most 8 bricks: 80 a second and
  // 64 at once. This is twice that, so that only something else than digging meets it. README.md
  // has what an edit costs.
  editWorkPerSecond: 160,
  editWorkBurst: 128,
  // A dig takes about 400 bytes.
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
