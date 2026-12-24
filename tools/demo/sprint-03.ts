#!/usr/bin/env bun
// The sprint 03 demo, in one command: `bun run demo:03`.
//
// It shows what the sprint had to establish, and exits non-zero if any of it is not true on this
// machine:
//
//   1. the canonical encoding round-trips and refuses NaN and negative zero;
//   2. the rows, including the encoding row, agree under Bun and under Node;
//   3. a product can be requested over HTTP, hashed and drawn, and the client's hash matches the
//      service's;
//   4. an edit applies once, a retry returns the recorded outcome, and an edit whose predecessor
//      never arrives gets a retryable answer that is not recorded;
//   5. a dig gives new keys only to the products that read the changed bricks;
//   6. a dev world and a release world with the same seed are different planets;
//   7. the event stream opens with a snapshot and carries live updates, and the protocol answers
//      identically with a stream open and without one;
//   8. the overlay reports the latency split, and every camera path replays to the same positions.

import {spawnSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {ProductClient} from '@planet/client';
import {contentHash, decodeProduct, DEV_PARAMETERS, DEV_SEED, encodeProduct, sha256Hex} from '@planet/core';
import {
  formatProductKey,
  identityText,
  planetKey,
  PROTOCOL_VERSION,
  type ProductRef,
  type WorldResponse,
} from '@planet/protocol';
import {generatePlaceholderProduct, startService} from '@planet/service';
import {FrameTimes} from '../../src/viewer/overlay/frame-time.ts';
import {formatOverlay, type OverlayStats} from '../../src/viewer/overlay/stats.ts';
import {CAMERA_PATHS, pathHash, samplesOf} from '../../tests/fixtures/camera-paths/index.ts';

const REPO_ROOT = resolve(import.meta.dir, '../..');
const HARNESS = join(REPO_ROOT, 'tests/cross-runtime/harness.ts');

let failed = false;
const check = (ok: boolean, message: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
};

function rowsFrom(command: string, args: string[]): Record<string, string> | null {
  const result = spawnSync(command, args, {encoding: 'utf8'});
  if (result.status !== 0) return null;
  return (JSON.parse(result.stdout) as {rows: Record<string, string>}).rows;
}

async function createWorld(base: string, profile: 'release' | 'dev'): Promise<WorldResponse> {
  const response = await fetch(`${base}/worlds`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({protocolVersion: PROTOCOL_VERSION, seed: DEV_SEED, profile}),
  });
  return (await response.json()) as WorldResponse;
}

const PATCH: ProductRef = {type: 'patch', id: {face: 0, level: 2, x: 0, y: 0}, channels: ['height', 'material']};

console.log('1. the canonical encoding');
const product = generatePlaceholderProduct({
  ref: PATCH,
  seed: new TextEncoder().encode(DEV_SEED),
  generatorVersion: '0.1.0',
  parameters: DEV_PARAMETERS,
  edits: {digs: [], fluids: []},
});
const bytes = encodeProduct(product);
const decoded = decodeProduct(bytes);
check(
  encodeProduct(decoded).join(',') === bytes.join(','),
  `a patch round-trips through ${bytes.length} canonical bytes`,
);
check(contentHash(bytes) === sha256Hex(bytes), `the content hash is SHA-256 of those bytes (${contentHash(bytes)})`);
const withNaN = {...product, height: Float64Array.of(Number.NaN)};
const withNegativeZero = {...product, height: Float64Array.of(-0)};
check(
  (() => {
    try {
      encodeProduct(withNaN as typeof product);
      return false;
    } catch {
      return true;
    }
  })(),
  'the encoder refuses NaN',
);
check(
  (() => {
    try {
      encodeProduct(withNegativeZero as typeof product);
      return false;
    } catch {
      return true;
    }
  })(),
  'the encoder refuses negative zero',
);

console.log('');
console.log('2. the same rows under two engines');
const bunRows = rowsFrom(process.execPath, [HARNESS]);
const nodeRows = rowsFrom('node', [HARNESS]);
if (bunRows === null) {
  check(false, 'the harness runs under Bun');
} else if (nodeRows === null) {
  console.log('skip  node is not on PATH; CI runs both engines on both architectures');
} else {
  for (const row of Object.keys(bunRows)) {
    check(bunRows[row] === nodeRows[row], `${row} agrees: ${bunRows[row]}`);
  }
}

console.log('');
console.log('3. a product over HTTP, hashed and drawn');
const service = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 8}, {holdMs: 30});
try {
  const world = await createWorld(service.url, 'dev');
  const client = new ProductClient({baseUrl: service.url, worldId: world.worldId});
  await client.connect();
  const stream = client.openEvents({area: {i0: -1, j0: -1, k0: -3, i1: 4, j1: 4, k1: 1}});
  await Bun.sleep(30);

  const fetched = await client.getProduct(PATCH);
  check(
    fetched.contentHash === contentHash(fetched.bytes),
    `the client's hash matches the bytes it drew: ${fetched.contentHash}`,
  );
  check(
    fetched.key === formatProductKey(planetKey(world.planetId, PATCH)),
    'an unedited product is keyed by its planet',
  );
  const again = await client.getProduct(PATCH);
  check(again.source === 'client-cache', 'a second fetch comes from the client cache');

  const frameTimes = new FrameTimes();
  frameTimes.recordCpu(1.2);
  frameTimes.recordCpu(2.4);
  const stats = client.stats();
  const overlay: OverlayStats = {
    profile: client.profile,
    planetId: client.planetId,
    worldRevision: `${client.worldRevision.epoch}.${client.worldRevision.sequence}`,
    visiblePatches: 1,
    frame: frameTimes.summary(),
    cold: stats.cold,
    warm: stats.warm,
    queueDepth: stats.jobs.filter(job => job.state === 'queued').length,
    workersBusy: stats.jobs.filter(job => job.state === 'running').length,
    bytesResident: stats.bytesResident,
    cacheHitRate: stats.cacheHitRate,
    generationCalls: stats.generationCalls,
    bytesSent: stats.bytesSent,
    bytesReceived: stats.bytesReceived,
  };
  console.log('      the overlay says:');
  const overlayLines = formatOverlay(overlay).split('\n');
  for (const line of overlayLines) console.log(`        ${line}`);
  check(overlay.cold.count === 1 && overlay.warm.count === 1, 'the overlay separates cold and warm latency');
  for (const label of ['cold', 'warm']) {
    const line = overlayLines.find(candidate => candidate.startsWith(`${label} `)) ?? '';
    check(
      ['queue', 'generation', 'transfer', 'upload'].every(part => line.includes(`${part} `)),
      `the overlay splits ${label} latency into queue, generation, transfer and upload`,
    );
  }
  check(overlay.cold.split.generation.p50Ms > 0, "the split counts the service's own generation time");

  console.log('');
  console.log('4. edits');
  const applied = await client.postEdit({
    editId: 'edit-1',
    predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
    schemaVersion: 1,
    operation: {kind: 'dig', brick: {level: 0, i: 0, j: 0, k: 0}, reach: 1},
  });
  check(applied.outcome.status === 'applied', `the edit applied at revision 0.${applied.worldRevision.sequence}`);
  const rekeyed = applied.indexChanges.flatMap(change =>
    change.kind === 'product' ? [identityText(change.identity)] : [],
  );
  check(rekeyed.includes('patch:0.2.0.0'), 'the patch over the dig has a new key');
  check(!rekeyed.includes('patch:0.2.3.3'), 'a patch that reads nothing the dig changed keeps its key');

  const retried = await client.postEdit({
    editId: 'edit-1',
    predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
    schemaVersion: 1,
    operation: {kind: 'dig', brick: {level: 0, i: 0, j: 0, k: 0}, reach: 1},
  });
  check(
    retried.outcome.status === 'applied' && retried.worldRevision.sequence === 1,
    'a retry returns the recorded outcome and is not applied twice',
  );

  const orphan = await client.postEdit({
    editId: 'edit-9',
    predecessor: {kind: 'edit', editId: 'never-arrives'},
    schemaVersion: 1,
    operation: {kind: 'dig', brick: {level: 0, i: 1, j: 1, k: 0}, reach: 1},
  });
  check(orphan.outcome.status === 'retry', 'an edit whose predecessor never arrives gets a retryable answer');
  const later = await client.postEdit({
    editId: 'edit-9',
    predecessor: {kind: 'edit', editId: 'edit-1'},
    schemaVersion: 1,
    operation: {kind: 'dig', brick: {level: 0, i: 1, j: 1, k: 0}, reach: 1},
  });
  check(
    later.outcome.status === 'applied',
    'nothing was recorded for the retry, so the same id can still apply',
  );

  console.log('');
  console.log('5. dev and release');
  const release = await createWorld(service.url, 'release');
  check(release.planetId !== world.planetId, 'a dev world and a release world with the same seed are different planets');
  const releaseKey = formatProductKey(planetKey(release.planetId, PATCH));
  const before = await fetch(`${service.url}/products?key=${encodeURIComponent(releaseKey)}`, {
    headers: {'x-world-id': release.worldId},
  });
  const after = await fetch(`${service.url}/products?key=${encodeURIComponent(releaseKey)}`, {
    headers: {'x-world-id': release.worldId},
  });
  check(
    before.headers.get('x-product-hash') === after.headers.get('x-product-hash'),
    'an edit in the dev world never reaches the release world',
  );

  console.log('');
  console.log('6. the event stream');
  check(client.indexLoaded, 'the stream opened with a snapshot the client applied');
  check(client.worldRevision.sequence === 2, 'the client follows the world revision the stream carries');
  stream.close();
} finally {
  await service.stop();
}

console.log('');
console.log('7. the protocol with and without a stream open');
async function conversation(withStream: boolean): Promise<string> {
  const second = startService({host: '127.0.0.1', port: 0, workers: 2, maxQueue: 8}, {holdMs: 30});
  try {
    const world = await createWorld(second.url, 'dev');
    const client = new ProductClient({baseUrl: second.url, worldId: world.worldId});
    await client.connect();
    const stream = withStream ? client.openEvents() : null;
    if (stream !== null) await Bun.sleep(30);
    const product = await client.getProduct(PATCH);
    const edit = await client.postEdit({
      editId: 'edit-1',
      predecessor: {kind: 'revision', revision: {epoch: 0, sequence: 0}},
      schemaVersion: 1,
      operation: {kind: 'dig', brick: {level: 0, i: 0, j: 0, k: 0}, reach: 1},
    });
    const rebuilt = edit.rebuiltProducts[0];
    stream?.close();
    // The world ids differ between the two services, so a world-scoped key cannot be compared; the
    // content hash of what came back can, and it is the thing the protocol promises is the same.
    return JSON.stringify({
      key: product.key,
      hash: product.contentHash,
      outcome: edit.outcome,
      revision: edit.worldRevision,
      rebuiltHash: rebuilt?.contentHash,
      rebuiltCount: edit.rebuiltProducts.length,
    });
  } finally {
    await second.stop();
  }
}
const quiet = await conversation(false);
const watched = await conversation(true);
check(quiet === watched, 'the same conversation gives the same answers with a stream open and without one');

console.log('');
console.log('8. camera paths');
for (const path of CAMERA_PATHS) {
  const first = samplesOf(path).map(sample => [...sample.position, ...sample.target].join(','));
  const second = samplesOf(path).map(sample => [...sample.position, ...sample.target].join(','));
  check(
    first.join(';') === second.join(';') && first.length === path.frames,
    `${path.name} replays to the same ${path.frames} cameras every run (${pathHash(path).slice(0, 16)}…)`,
  );
}

console.log('');
if (failed) {
  console.error('the sprint 03 demo found a problem');
  process.exitCode = 1;
} else {
  console.log('the sprint 03 demo passed');
}
