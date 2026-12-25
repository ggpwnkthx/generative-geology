// `GET /worlds/:worldId/cavities?cell=<face>.<level>.<x>.<y>` — the bricks natural cavities may open under a cell.
//
// The client needs bricks only where something other than the ground's surface can be seen: here, and
// around the edited bricks its index lists. Without this it would have to try every brick, or
// generate what the service generates.
import {PROTOCOL_VERSION, parseIdentityText, type CavitiesResponse} from '@planet/protocol';
import type {User} from '../auth/authorize.ts';
import {unservableReason} from '../edits/dependencies.ts';
import {CancelledError, QueueFullError} from '../workers/pool.ts';
import {badRequest, jsonError, noPlanet, notFound, worldHeaders, type ServiceContext} from './context.ts';

export async function handleCavities(
  request: Request,
  worldId: string,
  context: ServiceContext,
  user: User,
  signal: AbortSignal,
): Promise<Response> {
  const state = context.authorize(user, worldId);
  if (state === null) return notFound();
  const {world} = state;

  const cellText = new URL(request.url).searchParams.get('cell') ?? '';
  const identity = parseIdentityText(`patch:${cellText}`);
  if (identity === null || identity.type !== 'patch') return badRequest('cell must be <face>.<level>.<x>.<y>');
  const unservable = unservableReason(identity, world.descriptor.parameters);
  if (unservable !== null) return badRequest(unservable);
  if (!context.planets.has(world.profile)) return noPlanet(world);

  context.limits.egress(user.id);
  const release = await context.limits.job(user.id, `cavities:${world.planetId}:${cellText}`, signal);
  let answer: string;
  try {
    const bricks = await context.products.cavities(world, identity.id, signal);
    const response: CavitiesResponse = {protocolVersion: PROTOCOL_VERSION, cell: identity.id, bricks};
    answer = JSON.stringify(response);
  } catch (error) {
    if (error instanceof CancelledError) return jsonError('the request was aborted', 499);
    if (error instanceof QueueFullError) return jsonError(error.message, 503);
    throw error;
  } finally {
    release();
  }
  // The world may have been deleted meanwhile.
  if (context.authorize(user, worldId) === null) return notFound();
  context.limits.sent(user.id, Buffer.byteLength(answer));
  return new Response(answer, {
    status: 200,
    headers: {...worldHeaders(world), 'content-type': 'application/json;charset=utf-8'},
  });
}
