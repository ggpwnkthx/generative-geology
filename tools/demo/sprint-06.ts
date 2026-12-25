#!/usr/bin/env bun
// The sprint 06 demo, in one command: `bun run demo:06`.
//
// It takes the hand-written slice through a local service and back, and exits non-zero if any of it
// is not true on this machine:
//
//   1. the slice generates, without sign-in: everything the viewer draws around its caves, with patches
//      on both sides of each tier cut-off;
//   2. the tunnel across the cube edge is dug, one edit after another, and only what the digs changed
//      gets new content;
//   3. the world is saved, and every cache is cleared: what is generated again has the same hashes;
//   4. the service restarts from the file, and a client that knows nothing gets the same world, with
//      the same hashes and the same triangles.
//
// Nothing is drawn here. To see it: `bun run dev`.

import {existsSync, mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {editTransport, ProductClient} from '@planet/client';
import {brickIdToString, cellAt, DEV_PARAMETERS, DEV_SEED, patchIdToString, sha256Hex} from '@planet/core';
import {EDIT_SCHEMA_VERSION, HEADERS, PROTOCOL_VERSION, type WorldResponse} from '@planet/protocol';
import {startService, type Service} from '@planet/service';
import {checkCutOffs, checkJoins, checkPlaces, checkWalls} from '../../src/viewer/checks/slice.ts';
import {FixedLevelStream} from '../../src/viewer/streaming/stream.ts';
import {positionAt, SliceView} from '../../src/viewer/streaming/view.ts';
import {tunnelDigs} from '../../tests/fixtures/slice/digging.ts';
import {place} from '../../tests/fixtures/slice/places.ts';

/** The planet the service serves: the hand-written slice. */
const PLANET_DATA = resolve(import.meta.dir, '../../tests/fixtures/slice');
/** Over the cave's mouth, beside the cube edge at 45° E: where the viewer opens. */
const CAVES = place(0.86, 45.00055);

let failed = false;
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
};

/** Runs one of the checks the viewer's page also runs. */
function shared(run: () => string): void {
  try {
    check(true, run());
  } catch (error) {
    check(false, (error as Error).message);
  }
}

const folder = mkdtempSync(join(tmpdir(), 'demo-06-'));
const worldFile = join(folder, 'worlds.json');
const start = (): Service =>
  startService(
    {host: '127.0.0.1', port: 0, workers: 4, maxQueue: 256, limits: {queuedRequests: 1_000}, planetData: PLANET_DATA, worldFile},
    {holdMs: 20},
  );

type Shown = {
  readonly client: ProductClient;
  readonly stream: FixedLevelStream;
  readonly view: SliceView;
  /** Waits until everything around the caves has come and is built. */
  draw(): Promise<void>;
  close(): void;
};

/** What a page of the viewer holds, without the graphics card. */
async function show(service: Service, worldId: string): Promise<Shown> {
  const client = new ProductClient({baseUrl: service.url, worldId, maxCachedProducts: 4_096, maxCachedBytes: 2 ** 28});
  await client.connect();
  // The snapshot that opens the stream of events says which products are edited.
  let events: {close(): void} | null = null;
  await new Promise<void>((resolveSnapshot, reject) => {
    events = client.openEvents({
      onMessage: message => {
        if (message.type === 'snapshot') resolveSnapshot();
      },
      onClose: reason => reject(new Error(`the event stream closed: ${reason}`)),
    });
  });
  const stream = new FixedLevelStream({client, parameters: DEV_PARAMETERS, level: DEV_PARAMETERS.finestPatchLevel}, CAVES);
  const view = new SliceView(positionAt(CAVES, 0, DEV_PARAMETERS), DEV_PARAMETERS);
  const draw = async (): Promise<void> => {
    while (!stream.settled) await Bun.sleep(5);
    while (!view.update(stream, 1_000).complete);
    const {failed: missing} = stream.status;
    if (missing > 0) throw new Error(`${missing} products did not come`);
  };
  await draw();
  const close = (): void => {
    stream.close();
    events?.close();
  };
  return {client, stream, view, draw, close};
}

/** The content hash of every product shown, by its ID. */
function hashesOf({stream}: Shown): Map<string, string> {
  return new Map([
    ...stream.loadedPatches.map(({planned, result}) => [patchIdToString(planned.id), result.contentHash] as const),
    ...stream.loadedBricks.map(({id, result}) => [brickIdToString(id), result.contentHash] as const),
  ]);
}

/** One hash over every triangle shown. */
function pictureHash({view}: Shown): string {
  const parts = [...view.patches, ...view.bricks]
    .map(([name, {geometry}]) => {
      const bytes = [geometry.positions, geometry.indices].map(({buffer}) => sha256Hex(new Uint8Array(buffer)));
      return [name, ...bytes].join(' ');
    })
    .sort();
  return sha256Hex(new TextEncoder().encode(parts.join('\n')));
}

const same = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean =>
  a.size === b.size && [...a].every(([name, hash]) => b.get(name) === hash);
const seconds = (from: number): string => `${((performance.now() - from) / 1_000).toFixed(1)} s`;

let service = start();
try {
  console.log('1. generate');
  const health = (await (await fetch(`${service.url}/health`)).json()) as {planets?: string[]};
  check(health.planets?.includes('dev') === true, 'a local service serves the slice as its dev planet, and asks nobody to sign in');
  const created = await fetch(`${service.url}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json', [HEADERS.request]: '1'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile: 'dev'}),
  });
  const {worldId} = (await created.json()) as WorldResponse;
  let started = performance.now();
  const page = await show(service, worldId);
  const {stream, view, client} = page;
  check(true, `${stream.loadedPatches.length} patches and ${stream.loadedBricks.length} bricks from nothing in ${seconds(started)}`);
  shared(() => checkPlaces(stream, view));
  shared(() => checkCutOffs(stream));
  shared(() => checkJoins(stream, view));
  shared(() => checkWalls(stream, view));
  const natural = hashesOf(page);

  console.log('');
  console.log('2. dig');
  const digs = tunnelDigs('Edge tunnel');
  const send = editTransport({baseUrl: service.url, client});
  started = performance.now();
  let applied = 0;
  for (const [at, operation] of digs.entries()) {
    const predecessor = {kind: 'revision', revision: client.worldRevision} as const;
    const answer = await send({editId: `dig-${at + 1}`, predecessor, schemaVersion: EDIT_SCHEMA_VERSION, operation}, AbortSignal.timeout(10_000));
    if (answer.outcome.status === 'applied') applied++;
  }
  check(applied === digs.length, `${applied} of ${digs.length} digs along the edge tunnel were applied, in ${seconds(started)}`);
  stream.refresh();
  await page.draw();
  const dug = hashesOf(page);
  const changed = [...dug].filter(([name, hash]) => natural.get(name) !== hash).map(([name]) => name);
  const opened = stream.loadedPatches.filter(({planned}) => changed.includes(patchIdToString(planned.id)));
  const across = new Set(digs.map(({centre}) => cellAt(centre, 0).face));
  check(changed.length > 0 && changed.length < dug.size / 2, `${changed.length} of the ${dug.size} products shown have new content, the others the hash they had`);
  check(opened.length > 0 && across.size === 2, `the tunnel opens ${opened.length} patches of ground, and runs from face ${[...across].join(' to face ')}`);
  shared(() => checkWalls(stream, view));
  const picture = pictureHash(page);

  console.log('');
  console.log('3. save, and clear every cache');
  service.products.clearCaches();
  check(service.products.cache.size === 0 && service.generator.cached.entries === 0, 'the service holds no product and no refinement');
  started = performance.now();
  const again = await show(service, worldId);
  check(same(hashesOf(again), dug), `all ${dug.size} products are generated again with the same hashes, in ${seconds(started)}`);
  again.close();
  page.close();
  const before = service.worlds.state(worldId);
  await service.stop();
  check(existsSync(worldFile), `the world is saved in ${existsSync(worldFile) ? (statSync(worldFile).size / 1_024).toFixed(0) : 0} KB, digs and index and no terrain`);

  console.log('');
  console.log('4. restart, and load it again');
  service = start();
  const after = service.worlds.state(worldId);
  check(
    after !== before && Bun.deepEquals(after.edits, before.edits) && Bun.deepEquals(after.head, before.head),
    `the new service has the world at revision ${after.head.revision.epoch}.${after.head.revision.sequence}, with ${after.edits.digs.length} digs`,
  );
  check(service.products.cache.size === 0, 'and nothing generated yet');
  const reloaded = await show(service, worldId);
  check(same(hashesOf(reloaded), dug), `the hashes of all ${dug.size} products are the same, the ${changed.length} dug ones among them`);
  check(pictureHash(reloaded) === picture, `the same triangles are drawn: ${picture}`);
  reloaded.close();
} catch (error) {
  check(false, `the demo stopped: ${(error as Error).message}`);
} finally {
  await service.stop();
  rmSync(folder, {recursive: true, force: true});
}

console.log('');
if (failed) {
  console.error('the sprint 06 demo found a problem');
  process.exitCode = 1;
} else {
  console.log('the sprint 06 demo passed');
}
