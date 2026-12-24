// How the service measures a product request.
//
// BUILD_PLAN.md, "Performance contract": split latency into queue, generation, transfer and upload
// to the GPU. The first two are measured where they happen — the queue wait by the job registry,
// generation by the worker — and this module adds the third: the time from having the bytes to
// handing the response over. The header itself is the protocol's `Server-Timing` format.
import type {ServerTiming} from '@planet/protocol';
import type {ProductFetch} from '../products/service.ts';

/** The clock every service measurement uses. */
export function now(): number {
  return performance.now();
}

/** The three measurements the service reports for one product response. */
export function productTiming(fetch: ProductFetch, transferMs: number): ServerTiming {
  return {queueMs: fetch.queueMs, generationMs: fetch.generationMs, transferMs};
}
