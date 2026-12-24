// Per-frame time, split into what the CPU did and what the GPU did.
//
// BUILD_PLAN.md, "Performance contract": measure per-frame CPU and GPU time. The CPU half is the
// time the frame's own work took, which the viewer measures directly. The GPU half needs the
// disjoint timer query extension, which is not available everywhere; where it is missing the
// summary says so rather than reporting a number nobody measured.
import {percentile} from '@planet/client';

export type FrameSummary = {
  readonly frames: number;
  readonly cpuP50Ms: number;
  readonly cpuP95Ms: number;
  readonly cpuMaxMs: number;
  /** Null when no GPU timing was available. */
  readonly gpuP50Ms: number | null;
  readonly gpuP95Ms: number | null;
  readonly gpuMaxMs: number | null;
};

/** How many frames are kept. */
const DEFAULT_LIMIT = 120;

function summarize(values: readonly number[]): {p50: number; p95: number; max: number} {
  if (values.length === 0) return {p50: 0, p95: 0, max: 0};
  const ascending = [...values].sort((a, b) => a - b);
  return {
    p50: percentile(ascending, 0.5),
    p95: percentile(ascending, 0.95),
    max: ascending[ascending.length - 1]!,
  };
}

export class FrameTimes {
  readonly #limit: number;
  readonly #cpu: number[] = [];
  readonly #gpu: number[] = [];

  constructor(limit: number = DEFAULT_LIMIT) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error(`frame limit must be a positive integer, got ${limit}`);
    this.#limit = limit;
  }

  /** Records the time the CPU spent on one frame. */
  recordCpu(milliseconds: number): void {
    this.#cpu.push(milliseconds);
    if (this.#cpu.length > this.#limit) this.#cpu.splice(0, this.#cpu.length - this.#limit);
  }

  /** Records the time the GPU spent on one frame, when a timer query could measure it. */
  recordGpu(milliseconds: number): void {
    this.#gpu.push(milliseconds);
    if (this.#gpu.length > this.#limit) this.#gpu.splice(0, this.#gpu.length - this.#limit);
  }

  /** The percentiles of what was recorded. */
  summary(): FrameSummary {
    const cpu = summarize(this.#cpu);
    const gpu = summarize(this.#gpu);
    return {
      frames: this.#cpu.length,
      cpuP50Ms: cpu.p50,
      cpuP95Ms: cpu.p95,
      cpuMaxMs: cpu.max,
      gpuP50Ms: this.#gpu.length === 0 ? null : gpu.p50,
      gpuP95Ms: this.#gpu.length === 0 ? null : gpu.p95,
      gpuMaxMs: this.#gpu.length === 0 ? null : gpu.max,
    };
  }

  clear(): void {
    this.#cpu.length = 0;
    this.#gpu.length = 0;
  }
}
