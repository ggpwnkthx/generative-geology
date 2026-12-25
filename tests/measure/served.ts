#!/usr/bin/env bun
// What a page asks a local service for: the viewer's fixed view from nothing, and the answers to digs.
//
//   bun tests/measure/served.ts
import {editTransport, ProductClient} from '@planet/client';
import {DEV_PARAMETERS, DEV_SEED} from '@planet/core';
import {EDIT_SCHEMA_VERSION} from '@planet/protocol';
import {DEVELOPMENT_CALLER, startService} from '@planet/service';
import {FixedLevelStream} from '../../src/viewer/streaming/stream.ts';
import {tunnelDigs} from '../fixtures/slice/digging.ts';
import {place} from '../fixtures/slice/places.ts';
import {report} from './clock.ts';

const WORKERS = 4;
const planetData = new URL('../fixtures/slice', import.meta.url).pathname;
const service = startService(
  {host: '127.0.0.1', port: 0, workers: WORKERS, maxQueue: 256, limits: {queuedRequests: 1_000}, planetData},
  {holdMs: 20},
);
try {
  const {worldId} = service.worlds.createWorld(DEV_SEED, 'dev', DEVELOPMENT_CALLER.user.id);
  const client = new ProductClient({baseUrl: service.url, worldId, maxCachedProducts: 4_096, maxCachedBytes: 2 ** 28});
  await client.connect();
  await new Promise<void>((resolve, reject) => {
    client.openEvents({
      onMessage: ({type}) => {
        if (type === 'snapshot') resolve();
      },
      onClose: reason => reject(new Error(reason)),
    });
  });
  const started = performance.now();
  const stream = new FixedLevelStream({client, parameters: DEV_PARAMETERS, level: DEV_PARAMETERS.finestPatchLevel}, place(0.86, 45.00055));
  while (!stream.settled) await Bun.sleep(2);
  const viewMs = performance.now() - started;
  const {patches, bricks} = stream.status;
  const {bytesReceived, cold} = client.stats();
  const refinements = service.generator.cached;
  stream.close();

  const answers: {products: number; bytes: number; wallMs: number}[] = [];
  let answerBytes = 0;
  const counting = async (...[url, init]: Parameters<typeof fetch>): Promise<Response> => {
    const response = await fetch(url, init);
    const body = await response.arrayBuffer();
    answerBytes = body.byteLength;
    return new Response(body, response);
  };
  const send = editTransport({baseUrl: service.url, client, fetch: counting as typeof fetch});
  // Both tunnels: one opens the ground and crosses the cube edge, the other joins the two cavities.
  for (const [at, operation] of [...tunnelDigs('Edge tunnel'), ...tunnelDigs('Joining shaft')].entries()) {
    const predecessor = {kind: 'revision', revision: client.worldRevision} as const;
    const from = performance.now();
    const answer = await send({editId: `dig-${at}`, predecessor, schemaVersion: EDIT_SCHEMA_VERSION, operation}, AbortSignal.timeout(20_000));
    if (answer.outcome.status !== 'applied') throw new Error(`dig ${at} was not applied`);
    answers.push({products: answer.rebuiltProducts.length, bytes: answerBytes, wallMs: performance.now() - from});
  }
  report({
    workers: WORKERS,
    view: {ms: viewMs, patches: patches.loaded, bricks: bricks.loaded, bytesReceived, cold, refinements},
    answers,
  });
} finally {
  await service.stop();
}
process.exit(0);
