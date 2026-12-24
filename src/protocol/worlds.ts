// Worlds: how one is created and how the service describes it.
//
// BUILD_PLAN.md, "Data and API": the seed is text hashed as UTF-8, normalized once by the core when
// the world is created and stored as bytes beside the original text. The wire therefore carries
// text on the way in and normalized bytes on the way out, and no generation path normalizes again.
//
// A `dev` world is labelled as such everywhere it appears, and the service refuses to export or
// share it: `dev` is a separate planet, and a figure measured on it must never be read as a
// `release` figure.
import {isProfileName, type ProfileName} from '@planet/core';
import {decodeBase64} from './base64.ts';
import {isRevision, type Revision} from './revision.ts';
import {isId, parsed, PROTOCOL_VERSION, refused, type ParseResult} from './version.ts';

/** The longest seed text the service accepts, in UTF-16 code units. */
export const MAX_SEED_LENGTH = 4096;

export type CreateWorldRequest = {
  readonly protocolVersion: string;
  /** Seed text; the service normalizes it once, here, and never again. */
  readonly seed: string;
  readonly profile: ProfileName;
};

export type WorldResponse = {
  readonly protocolVersion: string;
  readonly worldId: string;
  readonly planetId: string;
  readonly profile: ProfileName;
  /** True for a `dev` world: disposable, never exported, never shared. */
  readonly dev: boolean;
  readonly generatorVersion: string;
  /** The normalized seed bytes, base64. */
  readonly seed: string;
  readonly worldRevision: Revision;
  /** The id of the world's latest edit, or null while it has none. */
  readonly latestEditId: string | null;
};

/** Parses a world-creation request as the service receives it. */
export function parseCreateWorldRequest(body: unknown): ParseResult<CreateWorldRequest> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('a world must be created from a JSON object');
  }
  const request = body as Record<string, unknown>;
  if (request['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(
      `unsupported protocol version ${JSON.stringify(request['protocolVersion'])}; this service speaks ${PROTOCOL_VERSION}`,
    );
  }
  const seed = request['seed'];
  if (typeof seed !== 'string') return refused('seed must be text');
  if (seed.length > MAX_SEED_LENGTH) return refused(`seed must be at most ${MAX_SEED_LENGTH} characters`);
  const profile = request['profile'];
  if (typeof profile !== 'string' || !isProfileName(profile)) {
    return refused('profile must be "release" or "dev"');
  }
  return parsed({protocolVersion: PROTOCOL_VERSION, seed, profile});
}

/** Parses a world description as a client receives it. */
export function parseWorldResponse(body: unknown): ParseResult<WorldResponse> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refused('a world description must be a JSON object');
  }
  const world = body as Record<string, unknown>;
  if (world['protocolVersion'] !== PROTOCOL_VERSION) {
    return refused(
      `unsupported protocol version ${JSON.stringify(world['protocolVersion'])}; this client speaks ${PROTOCOL_VERSION}`,
    );
  }
  if (!isId(world['worldId'])) return refused('worldId must be an identifier');
  if (typeof world['planetId'] !== 'string' || !/^[0-9a-f]{64}$/.test(world['planetId'])) {
    return refused('planetId must be 64 lowercase hexadecimal digits');
  }
  const profile = world['profile'];
  if (typeof profile !== 'string' || !isProfileName(profile)) return refused('profile must be "release" or "dev"');
  if (typeof world['dev'] !== 'boolean' || world['dev'] !== (profile === 'dev')) {
    return refused('dev must be true exactly for a dev world');
  }
  if (typeof world['generatorVersion'] !== 'string' || world['generatorVersion'] === '') {
    return refused('generatorVersion must be a non-empty string');
  }
  if (typeof world['seed'] !== 'string' || decodeBase64(world['seed']) === null) {
    return refused('seed must be canonical base64 of the normalized seed bytes');
  }
  if (!isRevision(world['worldRevision'])) return refused('worldRevision must be {epoch, sequence}');
  const latestEditId = world['latestEditId'];
  if (latestEditId !== null && !isId(latestEditId)) return refused('latestEditId must be an identifier or null');
  return parsed({
    protocolVersion: PROTOCOL_VERSION,
    worldId: world['worldId'],
    planetId: world['planetId'],
    profile,
    dev: world['dev'],
    generatorVersion: world['generatorVersion'],
    seed: world['seed'],
    worldRevision: world['worldRevision'],
    latestEditId,
  });
}
