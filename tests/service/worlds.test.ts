// World endpoints: creation, description, the profile label, and the refusal to export a dev world.
import {afterEach, describe, expect, test} from 'bun:test';
import {describePlanet, DEV_SEED, normalizeSeed, planetId} from '@planet/core';
import {parseWorldResponse, PROTOCOL_VERSION, type WorldResponse} from '@planet/protocol';
import {DevWorldError, startService, type Service} from '@planet/service';

const running: Service[] = [];
function start(): Service {
  const service = startService({host: '127.0.0.1', port: 0, workers: 1, maxQueue: 4});
  running.push(service);
  return service;
}

afterEach(async () => {
  await Promise.all(running.splice(0).map(service => service.stop()));
});

async function create(service: Service, body: unknown): Promise<Response> {
  return fetch(`${service.url}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function createWorld(service: Service, seed: string, profile: 'release' | 'dev'): Promise<WorldResponse> {
  const response = await create(service, {protocolVersion: PROTOCOL_VERSION, seed, profile});
  expect(response.status).toBe(201);
  const parsed = parseWorldResponse(await response.json());
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe('creating a world', () => {
  test('answers with the descriptor, the profile label and the head', async () => {
    const service = start();
    const response = await create(service, {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'});
    expect(response.status).toBe(201);
    expect(response.headers.get('x-planet-profile')).toBe('dev');
    expect(response.headers.get('x-protocol-version')).toBe(PROTOCOL_VERSION);
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    const parsed = parseWorldResponse(await response.json());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.profile).toBe('dev');
    expect(parsed.value.dev).toBe(true);
    expect(parsed.value.generatorVersion).toBe('0.1.0');
    expect(parsed.value.worldRevision).toEqual({epoch: 0, sequence: 0});
    expect(parsed.value.latestEditId).toBeNull();
    expect(parsed.value.planetId).toBe(planetId(describePlanet(normalizeSeed(DEV_SEED), 'dev')));
  });

  test('normalizes the seed once, so two spellings of one seed are one planet', async () => {
    const service = start();
    const precomposed = await createWorld(service, 'caf\u00e9', 'release');
    const decomposed = await createWorld(service, 'cafe\u0301', 'release');
    expect(decomposed.planetId).toBe(precomposed.planetId);
    expect(decomposed.worldId).not.toBe(precomposed.worldId);
  });

  test('a dev world and a release world with the same seed are different planets', async () => {
    const service = start();
    const release = await createWorld(service, DEV_SEED, 'release');
    const dev = await createWorld(service, DEV_SEED, 'dev');
    expect(dev.planetId).not.toBe(release.planetId);
    expect(dev.profile).toBe('dev');
    expect(release.profile).toBe('release');
    expect(release.dev).toBe(false);
  });

  test('refuses text that is not well-formed Unicode, and anything else it cannot read', async () => {
    const service = start();
    const badSeed = await create(service, {protocolVersion: PROTOCOL_VERSION, seed: 'bad \ud800 seed', profile: 'dev'});
    expect(badSeed.status).toBe(400);
    expect((await badSeed.json()).error).toMatch(/unpaired high surrogate/);

    for (const body of [
      'not json',
      [],
      null,
      {protocolVersion: '2', seed: DEV_SEED, profile: 'dev'},
      {protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'staging'},
      {protocolVersion: PROTOCOL_VERSION, seed: 7, profile: 'dev'},
      {protocolVersion: PROTOCOL_VERSION, seed: 'x'.repeat(4097), profile: 'dev'},
    ]) {
      expect((await create(service, body)).status).toBe(400);
    }
  });

  test('answers other methods and routes', async () => {
    const service = start();
    expect((await fetch(`${service.url}/worlds`)).status).toBe(405);
    expect((await fetch(`${service.url}/worlds`, {method: 'GET'})).headers.get('allow')).toBe('POST');
    expect((await fetch(`${service.url}/worlds/`)).status).toBe(404);
  });
});

describe('describing a world', () => {
  test('answers with what creation answered', async () => {
    const service = start();
    const world = await createWorld(service, DEV_SEED, 'dev');
    const response = await fetch(`${service.url}/worlds/${world.worldId}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-world-revision')).toBe('0.0');
    const parsed = parseWorldResponse(await response.json());
    expect(parsed).toEqual({ok: true, value: world});
  });

  test('a world nobody created is not found', async () => {
    const service = start();
    expect((await fetch(`${service.url}/worlds/nope`)).status).toBe(404);
    expect((await fetch(`${service.url}/worlds/nope/export`)).status).toBe(404);
  });
});

describe('exporting a world', () => {
  test('refuses a dev world outright', async () => {
    const service = start();
    const world = await createWorld(service, DEV_SEED, 'dev');
    const response = await fetch(`${service.url}/worlds/${world.worldId}/export`);
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/dev world/);
    expect(() => service.worlds.assertExportable(world.worldId)).toThrow(DevWorldError);
  });

  test('says a release world has no export yet, and does not pretend otherwise', async () => {
    const service = start();
    const world = await createWorld(service, DEV_SEED, 'release');
    const response = await fetch(`${service.url}/worlds/${world.worldId}/export`);
    expect(response.status).toBe(501);
    expect((await response.json()).error).toMatch(/sprint 21/);
    expect(service.worlds.assertExportable(world.worldId).worldId).toBe(world.worldId);
  });
});
