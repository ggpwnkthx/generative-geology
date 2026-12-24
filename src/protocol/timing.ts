// The `Server-Timing` header: how the service spent a product request.
//
// BUILD_PLAN.md, "Performance contract": split latency into queue, generation, transfer and upload
// to the GPU. The service can measure the first three — how long the request waited for a worker,
// how long the worker generated, and how long it took to hand the bytes over — and reports them
// here; the client adds the upload. The header is the standard `Server-Timing` shape, so a proxy
// or a browser's timing panel can read it without knowing this project.

/** What the service measured for one product request, in milliseconds. */
export type ServerTiming = {
  /** From accepting the request to a worker starting the job. */
  readonly queueMs: number;
  /** The worker's own generation time. */
  readonly generationMs: number;
  /** From having the bytes to the response being handed to the server. */
  readonly transferMs: number;
};

const NAMES = ['queue', 'generation', 'transfer'] as const;

function formatDuration(milliseconds: number): string {
  return milliseconds.toFixed(3);
}

/** The header value for a measurement. */
export function formatServerTiming(timing: ServerTiming): string {
  return `queue;dur=${formatDuration(timing.queueMs)}, generation;dur=${formatDuration(timing.generationMs)}, transfer;dur=${formatDuration(timing.transferMs)}`;
}

/**
 * The measurements in a header value.
 *
 * A missing or malformed entry is left out rather than guessed, so a client that sees no
 * `generation` knows the service did not report one.
 */
export function parseServerTiming(text: string): Partial<ServerTiming> {
  const timing: {queueMs?: number; generationMs?: number; transferMs?: number} = {};
  if (typeof text !== 'string') return timing;
  for (const entry of text.split(',')) {
    const [name, ...parameters] = entry.trim().split(';');
    if (name === undefined || !NAMES.includes(name as (typeof NAMES)[number])) continue;
    const duration = parameters.map(parameter => parameter.trim()).find(parameter => parameter.startsWith('dur='));
    if (duration === undefined) continue;
    const value = Number(duration.slice('dur='.length));
    if (!Number.isFinite(value) || value < 0) continue;
    if (name === 'queue') timing.queueMs = value;
    else if (name === 'generation') timing.generationMs = value;
    else timing.transferMs = value;
  }
  return timing;
}
