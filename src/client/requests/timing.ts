// How a product fetch spent its time.
//
// BUILD_PLAN.md, "Performance contract": measure cold and warm patch latency p50/p95, and split
// latency into queue, generation, transfer and upload to the GPU. The service measures the first
// two and reports them in a header; the client measures the transfer and, with the viewer, the
// upload. This module holds the split together and reduces it to the percentiles the overlay
// shows.

/** Where the bytes of a product came from. */
export type TimingSource = 'client-cache' | 'service-cache' | 'generated';

/** One fetch, split into the four parts the performance contract names. */
export type ProductTiming = {
  /** The product key that was fetched. */
  readonly key: string;
  readonly source: TimingSource;
  /** The job's wait for a worker, as the service reports it. */
  readonly queueMs: number;
  /** The service's own generation time. */
  readonly generationMs: number;
  /** The rest of the round trip: the network both ways, and verifying and decoding the bytes. */
  readonly transferMs: number;
  /** From the decoded product to the GPU upload finishing; zero when nothing was uploaded. */
  readonly uploadMs: number;
  /** Request to drawable: queue, generation, transfer and upload together. */
  readonly totalMs: number;
};

/** The parts a fetch is split into, as the performance contract names and orders them. */
export const TIMING_PARTS = ['queue', 'generation', 'transfer', 'upload'] as const;

export type TimingPart = (typeof TIMING_PARTS)[number];

/** The median and the 95th percentile of one measurement. */
export type Percentiles = {
  readonly p50Ms: number;
  readonly p95Ms: number;
};

/** A percentile summary of a set of timings: the whole fetch, and each part of it. */
export type TimingSummary = Percentiles & {
  readonly count: number;
  readonly maxMs: number;
  /**
   * Percentiles of each part, taken over that part alone.
   *
   * They need not add up to the total's: the fetch that waited longest in the queue is rarely the
   * one that took longest to upload.
   */
  readonly split: Readonly<Record<TimingPart, Percentiles>>;
};

/** The clock every client measurement uses. */
export function now(): number {
  return performance.now();
}

/**
 * The nearest-rank percentile of an ascending sample list.
 *
 * Nearest rank rather than an interpolated value: a percentile of a latency trace is a real
 * observation, and reporting one that no request had would make a target look met when it was not.
 */
export function percentile(ascending: ArrayLike<number>, fraction: number): number {
  if (ascending.length === 0) return 0;
  if (fraction <= 0) return ascending[0]!;
  if (fraction >= 1) return ascending[ascending.length - 1]!;
  const rank = Math.ceil(fraction * ascending.length) - 1;
  return ascending[rank < 0 ? 0 : rank >= ascending.length ? ascending.length - 1 : rank]!;
}

function percentilesOf(ascending: ArrayLike<number>): Percentiles {
  return {p50Ms: percentile(ascending, 0.5), p95Ms: percentile(ascending, 0.95)};
}

function summarize(timings: readonly ProductTiming[]): TimingSummary {
  // The overlay asks for this every frame. A typed array sorts by value without a comparator, and
  // with a full log that takes the browser about a third of the time.
  const ascending = (measure: (timing: ProductTiming) => number): Float64Array =>
    new Float64Array(timings.map(measure)).sort();
  const totals = ascending(timing => timing.totalMs);
  return {
    count: totals.length,
    ...percentilesOf(totals),
    maxMs: percentile(totals, 1),
    split: {
      queue: percentilesOf(ascending(timing => timing.queueMs)),
      generation: percentilesOf(ascending(timing => timing.generationMs)),
      transfer: percentilesOf(ascending(timing => timing.transferMs)),
      upload: percentilesOf(ascending(timing => timing.uploadMs)),
    },
  };
}

/** How many timings are kept. Older ones are dropped, so a long session cannot grow without bound. */
const DEFAULT_LIMIT = 512;

/**
 * The timings a client has recorded, and the percentiles the overlay reports.
 *
 * Cold means the service generated the product; warm means a cache answered — the service's or
 * the client's own. The two are reported separately because the numbers table gives each its own
 * target.
 */
export class ProductTimings {
  readonly #limit: number;
  readonly #timings: ProductTiming[] = [];

  constructor(limit: number = DEFAULT_LIMIT) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error(`timing limit must be a positive integer, got ${limit}`);
    this.#limit = limit;
  }

  /** Timings recorded so far, oldest first. */
  get timings(): readonly ProductTiming[] {
    return this.#timings;
  }

  /** Records one fetch. */
  record(timing: ProductTiming): void {
    this.#timings.push(timing);
    if (this.#timings.length > this.#limit) this.#timings.splice(0, this.#timings.length - this.#limit);
  }

  /** Percentiles over every recorded fetch. */
  all(): TimingSummary {
    return summarize(this.#timings);
  }

  /**
   * Amends the most recent timing recorded for a key.
   *
   * A product is fetched first and uploaded to the GPU afterwards, so the upload belongs to a fetch
   * that has already been recorded. Amending keeps one sample per fetch instead of two.
   */
  amend(key: string, changes: Partial<ProductTiming>): boolean {
    for (let index = this.#timings.length - 1; index >= 0; index--) {
      const timing = this.#timings[index]!;
      if (timing.key !== key) continue;
      this.#timings[index] = {...timing, ...changes};
      return true;
    }
    return false;
  }

  /** Percentiles over fetches the service generated. */
  cold(): TimingSummary {
    return summarize(this.#timings.filter(timing => timing.source === 'generated'));
  }

  /** Percentiles over fetches a cache answered. */
  warm(): TimingSummary {
    return summarize(this.#timings.filter(timing => timing.source !== 'generated'));
  }

  clear(): void {
    this.#timings.length = 0;
  }
}
