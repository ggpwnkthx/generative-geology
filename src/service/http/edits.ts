// `POST /edits` — one edit, and the products it rebuilt near the player.
//
// BUILD_PLAN.md, "Service protocol": an edit is posted as {worldId, editId, predecessor, operation}
// and returns the outcome, the new revision, the index changes and the rebuilt meshes and collision
// data near the player. Other affected products are fetched normally.
import {
  encodeBase64,
  formatRevision,
  HEADERS,
  identityText,
  parseEditRequest,
  PROTOCOL_VERSION,
  refOf,
  type EditResponse,
  type ProductIdentity,
  type RebuiltProduct,
} from '@planet/protocol';
import type {BrickId, Channel} from '@planet/core';
import type {User} from '../auth/authorize.ts';
import {identityPosition} from '../edits/dependencies.ts';
import type {SubmitResult} from '../edits/state.ts';
import {UnknownWorldError} from '../edits/world.ts';
import {CancelledError, QueueFullError} from '../workers/pool.ts';
import {badRequest, jsonError, notFound, worldHeaders, type ServiceContext} from './context.ts';

/** The channels a rebuilt product carries: what the client draws and collides with. */
const REBUILT_CHANNELS: Record<ProductIdentity['type'], readonly Channel[]> = {
  patch: ['height', 'material'],
  brick: ['material', 'density', 'fluid'],
};

/**
 * How many products one edit response rebuilds.
 *
 * The radius is what decides which products are near; this bounds the response when an edit touches
 * a lot. Everything beyond it is fetched normally, which is what the protocol says happens to the
 * other affected products.
 */
export const MAX_REBUILT_PRODUCTS = 32;

/** The squared distance, in bricks, from a product to the nearest brick the edit touched. */
function distanceToEdit(identity: ProductIdentity, touched: readonly BrickId[]): number {
  if (touched.length === 0) return Number.POSITIVE_INFINITY;
  const position = identityPosition(identity);
  let nearest = Number.POSITIVE_INFINITY;
  for (const brick of touched) {
    const di = position.i - brick.i;
    const dj = position.j - brick.j;
    const dk = position.k - brick.k;
    const distance = di * di + dj * dj + dk * dk;
    if (distance < nearest) nearest = distance;
  }
  return nearest;
}

/** Ascending text order, for a stable tie-break between two products at the same distance. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export async function handleEditPost(request: Request, context: ServiceContext, user: User): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest('body is not JSON');
  }
  const parsed = parseEditRequest(body);
  if (!parsed.ok) return badRequest(parsed.error);
  const edit = parsed.value;

  const state = context.authorize(user, edit.worldId);
  if (state === null) return notFound();

  const parameters = state.world.descriptor.parameters;
  if (edit.operation.kind === 'dig' && edit.operation.reach > parameters.maxEditReachBricks) {
    return badRequest(`a dig may reach at most ${parameters.maxEditReachBricks} bricks`);
  }

  let result: SubmitResult;
  try {
    result = await context.worlds.submit(edit);
  } catch (error) {
    // The world was deleted while the edit was held for its predecessor.
    if (error instanceof UnknownWorldError) return notFound();
    throw error;
  }

  // The nearest products first, so the cap keeps what the player is looking at rather than
  // whatever happened to sort first.
  const brickSize = parameters.brickVoxels * parameters.voxelMeters;
  const radiusBricks = parameters.rebuiltProductsRadiusMeters / brickSize;
  const near = result.indexChanges
    .flatMap(change => (change.kind === 'product' ? [change] : []))
    .map(change => ({change, distance: distanceToEdit(change.identity, result.touchedBricks)}))
    .filter(entry => entry.distance <= radiusBricks * radiusBricks)
    .sort(
      (a, b) =>
        a.distance - b.distance || byText(identityText(a.change.identity), identityText(b.change.identity)),
    )
    .slice(0, MAX_REBUILT_PRODUCTS);

  const rebuilt: RebuiltProduct[] = [];
  const seen = new Set<string>();
  for (const {change} of near) {
    const ref = refOf(change.identity, REBUILT_CHANNELS[change.identity.type]);
    try {
      // From the edits as this one left them, not from the live state: others may have applied
      // since, and what they changed belongs under newer keys.
      const product = await context.products.fetch(result.edited, ref, change.revision, request.signal);
      if (seen.has(product.key)) continue;
      seen.add(product.key);
      rebuilt.push({key: product.key, contentHash: product.contentHash, bytes: encodeBase64(product.bytes)});
    } catch (error) {
      if (error instanceof CancelledError) return jsonError('the request was aborted', 499);
      if (error instanceof QueueFullError) return jsonError(error.message, 503);
      throw error;
    }
  }

  // Rebuilding took time, and the world may have been deleted in it.
  if (context.authorize(user, edit.worldId) === null) return notFound();

  const response: EditResponse = {
    protocolVersion: PROTOCOL_VERSION,
    worldId: edit.worldId,
    editId: edit.editId,
    schemaVersion: edit.schemaVersion,
    outcome: result.outcome,
    worldRevision: result.worldRevision,
    indexChanges: result.indexChanges,
    rebuiltProducts: rebuilt,
  };
  return Response.json(response, {
    status: 200,
    headers: {
      ...worldHeaders(state.world),
      [HEADERS.worldRevision]: formatRevision(result.worldRevision),
    },
  });
}
