// What the overlay is told about latency: the total, and where it went.
import {describe, expect, test} from 'bun:test';
import {ProductTimings, type TimingSource} from '@planet/client';

/** Records one fetch from its four parts. */
function record(
  timings: ProductTimings,
  source: TimingSource,
  [queueMs, generationMs, transferMs, uploadMs]: readonly [number, number, number, number],
): void {
  timings.record({
    key: `product-${timings.timings.length}`,
    source,
    queueMs,
    generationMs,
    transferMs,
    uploadMs,
    totalMs: queueMs + generationMs + transferMs + uploadMs,
  });
}

describe('the timing summary', () => {
  test('gives every part its own percentiles, for cold and warm fetches apart', () => {
    const timings = new ProductTimings();
    // No fetch is the middle one in every part, so a summary that read the parts off the fetch at
    // the total's percentile would give different numbers.
    record(timings, 'generated', [1, 30, 200, 6000]);
    record(timings, 'client-cache', [0, 0, 0, 7]);
    record(timings, 'generated', [2, 10, 300, 4000]);
    record(timings, 'service-cache', [0.5, 0, 8, 9]);
    record(timings, 'generated', [3, 20, 100, 5000]);

    expect(timings.cold()).toEqual({
      count: 3,
      p50Ms: 5123,
      p95Ms: 6231,
      maxMs: 6231,
      split: {
        queue: {p50Ms: 2, p95Ms: 3},
        generation: {p50Ms: 20, p95Ms: 30},
        transfer: {p50Ms: 200, p95Ms: 300},
        upload: {p50Ms: 5000, p95Ms: 6000},
      },
    });
    expect(timings.warm()).toEqual({
      count: 2,
      p50Ms: 7,
      p95Ms: 17.5,
      maxMs: 17.5,
      split: {
        queue: {p50Ms: 0, p95Ms: 0.5},
        generation: {p50Ms: 0, p95Ms: 0},
        transfer: {p50Ms: 0, p95Ms: 8},
        upload: {p50Ms: 7, p95Ms: 9},
      },
    });
  });

  test('an empty summary is all zeros', () => {
    const none = {p50Ms: 0, p95Ms: 0};
    expect(new ProductTimings().cold()).toEqual({
      count: 0,
      p50Ms: 0,
      p95Ms: 0,
      maxMs: 0,
      split: {queue: none, generation: none, transfer: none, upload: none},
    });
  });
});
