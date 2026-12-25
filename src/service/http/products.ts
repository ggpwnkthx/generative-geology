// `GET /products?key=…` — one immutable product, by key.
//
// BUILD_PLAN.md, "Service protocol": GET fetches immutable products by key; the request also names
// the world and, in a header, the minimum world revision the service must have — a minimum that is
// not part of the key. If a requested key does not match the service's index, the service returns
// the current product revision instead of the product and the client asks again, so a stale index
// costs a round trip but never shows wrong terrain.
import {
  compareRevisions,
  formatProductKey,
  formatRevision,
  formatServerTiming,
  HEADERS,
  identityOf,
  isId,
  parseProductKey,
  parseRevision,
  planetKey,
  PROTOCOL_VERSION,
  worldKey,
  type Revision,
} from '@planet/protocol';
import type {User} from '../auth/authorize.ts';
import {unservableReason} from '../edits/dependencies.ts';
import type {ProductFetch} from '../products/service.ts';
import {editedState, productRevision} from '../edits/index.ts';
import type {World} from '../edits/state.ts';
import {CancelledError, QueueFullError} from '../workers/pool.ts';
import {badRequest, jsonError, noPlanet, notFound, worldHeaders, type ServiceContext} from './context.ts';
import {fetchProduct} from './limits.ts';
import {now, productTiming} from './timing.ts';

/** 409: the key the client asked for is not the key the index has. */
function staleKey(world: World, currentKey: string, revision: Revision | null): Response {
  return Response.json(
    {
      protocolVersion: PROTOCOL_VERSION,
      error: 'the requested key does not match the edited-product index',
      currentKey,
      productRevision: revision,
    },
    {status: 409, headers: {...worldHeaders(world), [HEADERS.productKey]: currentKey}},
  );
}

/** 409: the service has not reached the revision the request needs. */
function revisionNotReached(world: World, worldRevision: Revision): Response {
  return Response.json(
    {
      protocolVersion: PROTOCOL_VERSION,
      error: 'the service has not reached the world revision this request needs',
      worldRevision,
    },
    {
      status: 409,
      headers: {...worldHeaders(world), [HEADERS.worldRevision]: formatRevision(worldRevision)},
    },
  );
}

export async function handleProductGet(
  request: Request,
  context: ServiceContext,
  user: User,
  signal: AbortSignal,
): Promise<Response> {
  const keyText = new URL(request.url).searchParams.get('key');
  if (keyText === null) return badRequest('a product request needs a key');
  const key = parseProductKey(keyText);
  if (key === null) return badRequest(`"${keyText}" is not a canonical product key`);

  const worldId = request.headers.get(HEADERS.worldId);
  if (worldId === null || !isId(worldId)) return badRequest(`${HEADERS.worldId} must name a world`);
  // Before the index and before the cache: what either holds says something about the world.
  const state = context.authorize(user, worldId);
  if (state === null) return notFound();
  const {world} = state;

  if (key.scope === 'planet' && key.planetId !== world.planetId) {
    return badRequest('the key names a different planet than the world in the request');
  }
  if (key.scope === 'world' && key.worldId !== worldId) {
    return badRequest('the key names a different world than the request');
  }

  const identity = identityOf(key.ref);
  const unservable = unservableReason(identity, world.descriptor.parameters);
  if (unservable !== null) return badRequest(unservable);
  if (!context.planets.has(world.profile)) return noPlanet(world);

  // The key must be the one the index gives this product now.
  const revision = productRevision(state, identity);
  const currentKey = formatProductKey(
    revision === null ? planetKey(world.planetId, key.ref) : worldKey(worldId, key.ref, revision),
  );
  if (currentKey !== keyText) return staleKey(world, currentKey, revision);

  const minimum = request.headers.get(HEADERS.minWorldRevision);
  if (minimum !== null) {
    const required = parseRevision(minimum);
    if (required === null) return badRequest(`${HEADERS.minWorldRevision} must be <epoch>.<sequence>`);
    if (compareRevisions(state.head.revision, required) < 0) {
      return revisionNotReached(world, state.head.revision);
    }
  }

  // Everything sent counts, from the cache or not; only what is generated needs a job slot.
  context.limits.egress(user.id);
  let result: ProductFetch;
  try {
    result = await fetchProduct(context, user, editedState(state), key.ref, revision, signal);
  } catch (error) {
    if (error instanceof CancelledError) return jsonError('the request was aborted', 499);
    if (error instanceof QueueFullError) return jsonError(error.message, 503);
    throw error;
  }
  // Generating took time, and the world may have been deleted in it.
  if (context.authorize(user, worldId) === null) return notFound();
  // The service can only measure its own share of the transfer: from having the bytes to handing
  // the response over. The wire is the client's to measure.
  const readyAt = now();
  const headers: Record<string, string> = {
    ...worldHeaders(world),
    'content-type': 'application/octet-stream',
    [HEADERS.productHash]: result.contentHash,
    [HEADERS.productKey]: result.key,
    [HEADERS.productSource]: result.source,
    [HEADERS.worldRevision]: formatRevision(state.head.revision),
    [HEADERS.serverTiming]: formatServerTiming(productTiming(result, now() - readyAt)),
  };
  // Compressed unless the client does not take it, which no browser does; the hash is of what it
  // unpacks to either way.
  const packed = /(^|[\s,])gzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(request.headers.get('accept-encoding') ?? '');
  // A response body wants a view over its own buffer; the fetch result is typed over any buffer, so
  // it is copied into one. The copy is the price of not trusting a view's offset and length.
  const body = new Uint8Array(result.packed);
  const sent = packed ? body : Bun.gunzipSync(body);
  if (packed) headers['content-encoding'] = 'gzip';
  context.limits.sent(user.id, sent.length);
  return new Response(sent, {status: 200, headers});
}
