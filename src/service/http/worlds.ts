// World endpoints: create a world, describe it, delete it, and refuse to export a dev one.
import {encodeBase64, formatRevision, parseCreateWorldRequest, PROTOCOL_VERSION, type WorldResponse} from '@planet/protocol';
import {InvalidSeedError} from '@planet/core';
import type {User} from '../auth/authorize.ts';
import {deleteWorld, worldTotal} from '../auth/delete.ts';
import type {World} from '../edits/state.ts';
import {DevWorldError} from '../edits/world.ts';
import {badRequest, forbidden, jsonError, NO_STORE, notFound, worldHeaders, type ServiceContext} from './context.ts';

function describe(world: World, revision: WorldResponse['worldRevision'], latestEditId: string | null): WorldResponse {
  return {
    protocolVersion: PROTOCOL_VERSION,
    worldId: world.worldId,
    planetId: world.planetId,
    profile: world.profile,
    dev: world.dev,
    generatorVersion: world.descriptor.generatorVersion,
    seed: encodeBase64(world.descriptor.seed),
    worldRevision: revision,
    latestEditId,
  };
}

/** `POST /worlds` — creates a world for the caller from seed text and a profile. */
export async function handleCreateWorld(request: Request, context: ServiceContext, user: User): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest('body is not JSON');
  }
  const parsed = parseCreateWorldRequest(body);
  if (!parsed.ok) return badRequest(parsed.error);

  let world: World;
  try {
    world = await context.limits.createWorld(
      user.id,
      () => worldTotal(user.id, context.worlds, context.tombstones),
      () => context.worlds.createWorld(parsed.value.seed, parsed.value.profile, user.id),
    );
  } catch (error) {
    // The seed is normalized here, once; text that is not well-formed Unicode never becomes a world.
    if (error instanceof InvalidSeedError) return badRequest(error.message);
    throw error;
  }
  context.worldFile?.changed();
  const head = context.worlds.head(world.worldId);
  return Response.json(describe(world, head.revision, head.latestEditId), {
    status: 201,
    headers: worldHeaders(world),
  });
}

/** `GET /worlds/:worldId` — the world's descriptor, its profile label and its head. */
export function handleGetWorld(worldId: string, context: ServiceContext, user: User): Response {
  const state = context.authorize(user, worldId);
  if (state === null) return notFound();
  const {world, head} = state;
  return Response.json(describe(world, head.revision, head.latestEditId), {
    status: 200,
    headers: {...worldHeaders(world), 'x-world-revision': formatRevision(head.revision)},
  });
}

/** `DELETE /worlds/:worldId` — the owner deletes the world, for good. */
export function handleDeleteWorld(worldId: string, context: ServiceContext, user: User): Response {
  if (!deleteWorld(user, worldId, context)) return notFound();
  // Before the answer, so that no crash after it brings the world back.
  context.worldFile?.changed();
  context.worldFile?.save();
  return new Response(null, {status: 204, headers: NO_STORE});
}

/**
 * `GET /worlds/:worldId/export` — the refusal, not the format.
 *
 * BUILD_PLAN.md: a `dev` world is disposable — labelled as such, never exported or shared. The
 * export and import formats arrive with the durable store in sprint 21; until then a release world
 * answers that the endpoint does not exist yet, and a dev world is refused outright.
 */
export function handleExportWorld(worldId: string, context: ServiceContext, user: User): Response {
  if (context.authorize(user, worldId) === null) return notFound();
  let world: World;
  try {
    world = context.worlds.assertExportable(worldId);
  } catch (error) {
    if (error instanceof DevWorldError) return forbidden(error.message);
    throw error;
  }
  return jsonError('world export arrives with the durable store in sprint 21', 501, worldHeaders(world));
}
