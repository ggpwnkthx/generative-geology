// `POST /edits` — one edit, and the products it rebuilt near the player.
//
// BUILD_PLAN.md, "Service protocol": an edit is posted as {worldId, editId, predecessor, operation}
// and returns the outcome, the new revision, the index changes and the rebuilt meshes and collision
// data near the player. Other affected products are fetched normally.
//
// Until meshes are built on the service, the products a mesh is made of stand in for them.
import {
  formatRevision,
  HEADERS,
  identityText,
  parseEditRequest,
  PROTOCOL_VERSION,
  refOf,
  type EditRequest,
  type EditResponse,
  type ProductIdentity,
  type RebuiltProduct,
} from '@planet/protocol';
import {brickCenter, type Channel, type DigOperation, type ProfileParameters} from '@planet/core';
import type {User} from '../auth/authorize.ts';
import type {SubmitResult, WorldState} from '../edits/state.ts';
import {UnknownWorldError} from '../edits/world.ts';
import {CancelledError, QueueFullError} from '../workers/pool.ts';
import {editRefusal, editWork} from '../limits/edits.ts';
import {badRequest, jsonError, noPlanet, notFound, worldHeaders, type ServiceContext} from './context.ts';
import {fetchProduct} from './limits.ts';

/** The channels a rebuilt product carries: what the client draws and collides with. */
const REBUILT_CHANNELS: Record<ProductIdentity['type'], readonly Channel[]> = {
  patch: ['height', 'material'],
  brick: ['material', 'density', 'fluid'],
  // Never rebuilt: no edit changes a feature set.
  features: ['features'],
};

/**
 * How many products one edit response rebuilds.
 *
 * The radius is what decides which products are near. The largest dig changes 2 × 2 × 2 bricks, which
 * the products of 4 × 4 × 4 read, and opens at most a few patches of each level. All of those fit: with
 * fewer the client would ask for the rest after every dig, and soon for more than it may. This only
 * bounds what a cave full of water can add. The rest is fetched normally.
 */
export const MAX_REBUILT_PRODUCTS = 96;

/** The distance from a dig to a product it changed. A patch it opened is where the dig is. */
function distanceToDig(identity: ProductIdentity, {centre}: DigOperation, parameters: ProfileParameters): number {
  if (identity.type !== 'brick') return 0;
  const middle = brickCenter(identity.id, parameters);
  return Math.hypot(middle.x - centre.x, middle.y - centre.y, middle.z - centre.z);
}

/** Ascending text order, for a stable tie-break between two products at the same distance. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The browser keeps an unconfirmed edit and sends it again, except after 400 or 413: those drop it
 * and every edit chained after it. So they are only for an edit that can never be applied, and what
 * time can change is a 429. Either way it is said before the edit is submitted, so no outcome is
 * recorded and the same id can be used again.
 */
export async function handleEditPost(
  request: Request,
  context: ServiceContext,
  user: User,
  signal: AbortSignal,
): Promise<Response> {
  const {limits, storedBytes} = context;
  let body: unknown;
  let bodyBytes: number;
  try {
    const text = await request.text();
    bodyBytes = Buffer.byteLength(text);
    if (bodyBytes > limits.limits.editBytes) {
      return jsonError(`an edit may be at most ${limits.limits.editBytes} bytes`, 413);
    }
    body = JSON.parse(text);
  } catch {
    return badRequest('body is not JSON');
  }
  const parsed = parseEditRequest(body);
  if (!parsed.ok) return badRequest(parsed.error);
  const edit = parsed.value;

  const state = context.authorize(user, edit.worldId);
  if (state === null) return notFound();

  const parameters = state.world.descriptor.parameters;
  const refusal = editRefusal(edit.operation, parameters);
  if (refusal !== null) return badRequest(refusal);
  if (!context.planets.has(state.world.profile)) return noPlanet(state.world);

  limits.egress(user.id);
  // An edit that was decided before gets the same answer again, and needs neither room nor work.
  const known = state.outcomes.has(edit.editId);
  if (!known) limits.storage(storedBytes.of(user.id), bodyBytes);
  const release = limits.edit(user.id, known ? 0 : editWork(edit.operation, parameters));
  try {
    return await decideEdit(edit, bodyBytes, state, context, user, signal);
  } finally {
    release();
  }
}

/** Submits an edit that is within the limits. From here on it is answered, not refused. */
async function decideEdit(
  edit: EditRequest,
  bodyBytes: number,
  state: WorldState,
  context: ServiceContext,
  user: User,
  signal: AbortSignal,
): Promise<Response> {
  const parameters = state.world.descriptor.parameters;
  let result: SubmitResult;
  try {
    result = await context.worlds.submit(edit);
    context.storedBytes.add(state, bodyBytes, result);
    context.worldFile?.changed();
  } catch (error) {
    // The world was deleted while the edit waited or was being applied.
    if (error instanceof UnknownWorldError) return notFound();
    // Nothing was decided, so the same edit may be sent again.
    if (error instanceof QueueFullError) return jsonError(error.message, 503);
    throw error;
  }

  // The nearest products first, so the cap keeps what the player is looking at rather than
  // whatever happened to sort first.
  const near = result.indexChanges
    .flatMap(change => (change.kind === 'product' ? [change] : []))
    .map(change => ({change, distance: distanceToDig(change.identity, edit.operation, parameters)}))
    .filter(entry => entry.distance <= parameters.rebuiltProductsRadiusMeters)
    .sort(
      (a, b) =>
        a.distance - b.distance || byText(identityText(a.change.identity), identityText(b.change.identity)),
    )
    .slice(0, MAX_REBUILT_PRODUCTS);

  let rebuilt: RebuiltProduct[];
  try {
    rebuilt = await Promise.all(
      near.map(async ({change: {identity, revision}}) => {
        // From the edits as this one left them, not from the live state: others may have applied
        // since, and what they changed belongs under newer keys.
        // The edit is decided, so its products wait for a slot in front of the user's others.
        const ref = refOf(identity, REBUILT_CHANNELS[identity.type]);
        const {key, contentHash, packed} = await fetchProduct(context, user, result.edited, ref, revision, signal, true);
        return {key, contentHash, bytes: Buffer.from(packed).toString('base64')};
      }),
    );
  } catch (error) {
    if (error instanceof CancelledError) return jsonError('the request was aborted', 499);
    if (error instanceof QueueFullError) return jsonError(error.message, 503);
    throw error;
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
  const answer = JSON.stringify(response);
  context.limits.sent(user.id, Buffer.byteLength(answer));
  return new Response(answer, {
    status: 200,
    headers: {
      'content-type': 'application/json;charset=utf-8',
      ...worldHeaders(state.world),
      [HEADERS.worldRevision]: formatRevision(result.worldRevision),
    },
  });
}
