import {DEV_SEED} from '@planet/core';
import type {JobRequest} from '../workers/protocol.ts';
import {CancelledError, QueueFullError, type WorkerPool} from '../workers/pool.ts';

export type JobSubmitOptions = {
  readonly signal?: AbortSignal;
  /** Waits for one of the user's job slots and returns what gives it back. */
  readonly takeSlot?: () => Promise<() => void>;
};

const MAX_SAMPLES = 1_000_000;
const DEFAULT_SAMPLES = 1_000;

/**
 * `POST /jobs` — runs one job on the pool and returns its outcome.
 *
 * A refused submission is not an outcome of the job: the queue is full (503) or the request is
 * malformed (400), and nothing was run.
 */
export async function handleJobSubmit(
  request: Request,
  pool: WorkerPool,
  options: JobSubmitOptions = {},
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest('body is not JSON');
  }
  const job = parseJobRequest(body);
  if (job === null) {
    return badRequest(`expected {kind: "placeholder.checksum", seed?: string, samples?: integer 0..${MAX_SAMPLES}}`);
  }
  let release: (() => void) | undefined;
  try {
    release = await options.takeSlot?.();
    const outcome = await pool.run(job, options.signal === undefined ? {} : {signal: options.signal});
    return Response.json({outcome}, {status: outcome.ok ? 200 : 422});
  } catch (error) {
    if (error instanceof QueueFullError) {
      return Response.json({error: error.message}, {status: 503});
    }
    if (error instanceof CancelledError) return Response.json({error: error.message}, {status: 499});
    throw error;
  } finally {
    release?.();
  }
}

export function parseJobRequest(body: unknown): JobRequest | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const {kind, seed, samples} = body as Record<string, unknown>;
  if (kind !== 'placeholder.checksum') return null;
  if (seed !== undefined && typeof seed !== 'string') return null;
  const count = samples === undefined ? DEFAULT_SAMPLES : samples;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MAX_SAMPLES) return null;
  return {kind, seed: seed ?? DEV_SEED, samples: count};
}

function badRequest(message: string): Response {
  return Response.json({error: message}, {status: 400});
}
