// Where the limits meet a request: the 429, the slot a generated product needs, and the end of a
// request whose session has ended.
import {formatProductKey, type ProductRef, type Revision} from '@planet/protocol';
import type {User} from '../auth/authorize.ts';
import type {Caller} from '../auth/sign-in.ts';
import type {EditedState} from '../edits/state.ts';
import type {LimitError} from '../limits/error.ts';
import type {ProductFetch} from '../products/service.ts';
import {jsonError, signInRequired, type ServiceContext} from './context.ts';
import {now} from './timing.ts';

/** 429: nothing was done, and the same request may succeed after this many seconds. */
export function tooManyRequests(error: LimitError): Response {
  return jsonError(error.message, 429, {'retry-after': String(Math.max(1, Math.ceil(error.retryAfterMs / 1000)))});
}

/**
 * Runs a handler for as long as its session lasts.
 *
 * The signal aborts when the client goes away and when the session ends, so what the handler waits
 * for is given up either way. Whatever it made of it, an ended session is answered as none.
 */
export async function whileSignedIn(
  request: Request,
  {session}: Caller,
  {signIn}: ServiceContext,
  handle: (signal: AbortSignal) => Promise<Response>,
): Promise<Response> {
  if (signIn === null || session === null) return handle(request.signal);
  const controller = new AbortController();
  let ended = false;
  const abort = (): void => controller.abort();
  if (request.signal.aborted) abort();
  request.signal.addEventListener('abort', abort, {once: true});
  const forgetSession = signIn.sessions.onEnd(session.key, () => {
    ended = true;
    abort();
  });
  try {
    const response = await handle(controller.signal);
    return ended ? signInRequired() : response;
  } finally {
    request.signal.removeEventListener('abort', abort);
    forgetSession();
  }
}

/**
 * Fetches a product for a user, who needs one of their job slots unless the cache holds it.
 *
 * Waiting for the slot is part of the queue time the response reports.
 */
export async function fetchProduct(
  {products, limits}: ServiceContext,
  user: User,
  state: EditedState,
  ref: ProductRef,
  revision: Revision | null,
  signal: AbortSignal,
  urgent = false,
): Promise<ProductFetch> {
  const key = formatProductKey(products.keyFor(state, ref, revision));
  if (products.cache.get(key) !== undefined) return products.fetch(state, ref, revision, signal);
  const askedAt = now();
  const release = await limits.job(user.id, key, signal, urgent);
  const waitedMs = now() - askedAt;
  try {
    // Urgent work was admitted with its request, so the pool does not turn it away either.
    const result = await products.fetch(state, ref, revision, signal, urgent);
    return {...result, queueMs: result.queueMs + waitedMs};
  } finally {
    release();
  }
}
