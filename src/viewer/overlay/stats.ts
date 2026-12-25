// The stats overlay: what the performance contract says must be visible.
//
// BUILD_PLAN.md, "Performance contract": measure cold and warm patch latency p50/p95, per-frame
// CPU and GPU time, worker queue depth, bytes resident, cache hit rate, generation calls per visible
// patch and bytes sent, and split the latency into queue, generation, transfer and upload. This
// module turns the numbers into the text the overlay shows; it holds no state and draws nothing, so
// what the overlay says can be checked without a browser.
import {TIMING_PARTS, type TimingSummary} from '@planet/client';
import type {FrameSummary} from './frame-time.ts';

export type OverlayStats = {
  readonly profile: string | null;
  readonly planetId: string | null;
  /** The world revision the client believes is current, as `<epoch>.<sequence>`. */
  readonly worldRevision: string;
  /** How many patches are drawn right now. */
  readonly visiblePatches: number;
  readonly frame: FrameSummary;
  /** Latency percentiles for fetches the service generated. */
  readonly cold: TimingSummary;
  /** Latency percentiles for fetches a cache answered. */
  readonly warm: TimingSummary;
  readonly queueDepth: number;
  readonly workersBusy: number;
  readonly bytesResident: number;
  readonly cacheHitRate: number;
  /** Fetches that reached the service, which is what a generation call is on this side. */
  readonly generationCalls: number;
  readonly bytesSent: number;
  readonly bytesReceived: number;
};

/** Generation calls per visible patch: what one patch costs to get on screen. */
export function generationCallsPerPatch(stats: OverlayStats): number {
  return stats.visiblePatches === 0 ? 0 : stats.generationCalls / stats.visiblePatches;
}

function milliseconds(value: number): string {
  return `${value.toFixed(1)} ms`;
}

function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function percent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

function latency(label: string, summary: TimingSummary): string {
  if (summary.count === 0) return `${label} none yet`;
  return `${label} p50 ${milliseconds(summary.p50Ms)} p95 ${milliseconds(summary.p95Ms)} (${summary.count})`;
}

/** Where the time of those fetches went, each part with its own p50 and p95. */
function split(summary: TimingSummary): string {
  if (summary.count === 0) return 'none yet';
  const parts = TIMING_PARTS.map(part => {
    const {p50Ms, p95Ms} = summary.split[part];
    return `${part} ${p50Ms.toFixed(1)}/${milliseconds(p95Ms)}`;
  });
  return `${parts.join(' · ')} (p50/p95)`;
}

/** The overlay text, one line per thing the contract asks to be visible. */
export function formatOverlay(stats: OverlayStats): string {
  const planet = stats.planetId === null ? 'not connected' : `${stats.planetId.slice(0, 8)}…`;
  const profile = stats.profile ?? 'unknown profile';
  const gpu =
    stats.frame.gpuP50Ms === null || stats.frame.gpuP95Ms === null
      ? 'gpu unavailable'
      : `gpu p50 ${milliseconds(stats.frame.gpuP50Ms)} p95 ${milliseconds(stats.frame.gpuP95Ms)}`;

  return [
    `planetary geology · ${profile} planet ${planet} · world revision ${stats.worldRevision}`,
    `frame    cpu p50 ${milliseconds(stats.frame.cpuP50Ms)} p95 ${milliseconds(stats.frame.cpuP95Ms)} · ${gpu}`,
    `patch    ${latency('cold', stats.cold)} · ${latency('warm', stats.warm)}`,
    `cold     ${split(stats.cold)}`,
    `warm     ${split(stats.warm)}`,
    `service  ${stats.queueDepth} queued · ${stats.workersBusy} busy`,
    `client   ${bytes(stats.bytesResident)} resident · hit rate ${percent(stats.cacheHitRate)} · ${generationCallsPerPatch(stats).toFixed(2)} generation calls per patch (${stats.visiblePatches} patches)`,
    `network  ${bytes(stats.bytesSent)} sent · ${bytes(stats.bytesReceived)} received`,
  ].join('\n');
}
