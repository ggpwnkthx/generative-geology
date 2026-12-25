// The page `frames.ts` opens: it draws nothing, and times what the viewer's main thread does to a product
// between its arrival and the draw, one product at a time.
import {ProductClient} from '@planet/client';
import {decodeProduct, DEV_PARAMETERS, encodeProduct} from '@planet/core';
import {FixedLevelStream} from '../../src/viewer/streaming/stream.ts';
import {positionAt, SliceView} from '../../src/viewer/streaming/view.ts';
import {place} from '../fixtures/slice/places.ts';

const CAVES = place(0.86, 45.00055);

export type MeshTimes = {readonly patchMs: number[]; readonly brickMs: number[]; readonly decodeMs: number[]};

async function measure(worldId: string): Promise<MeshTimes> {
  const client = new ProductClient({baseUrl: `${location.origin}/api`, worldId, maxCachedProducts: 4_096, maxCachedBytes: 2 ** 28});
  await client.connect();
  await new Promise<void>(resolve => {
    client.openEvents({
      onMessage: ({type}) => {
        if (type === 'snapshot') resolve();
      },
      onClose: () => undefined,
    });
  });
  const stream = new FixedLevelStream({client, parameters: DEV_PARAMETERS, level: DEV_PARAMETERS.finestPatchLevel}, CAVES);
  while (!stream.settled) await new Promise(resolve => setTimeout(resolve, 5));
  const times: MeshTimes = {patchMs: [], brickMs: [], decodeMs: []};
  // Twice: the second view is built with the engine warm.
  for (let round = 0; round < 2; round++) {
    const view = new SliceView(positionAt(CAVES, 230, DEV_PARAMETERS), DEV_PARAMETERS);
    for (let complete = false; !complete; ) {
      const from = performance.now();
      // Without a budget it builds exactly one mesh.
      const update = view.update(stream, 0);
      const took = performance.now() - from;
      complete = update.complete;
      const [key] = update.built;
      if (key !== undefined && round === 1) (key.includes('brick') ? times.brickMs : times.patchMs).push(took);
    }
  }
  for (const {product} of [...stream.loadedPatches, ...stream.loadedBricks]) {
    const bytes = encodeProduct(product);
    const from = performance.now();
    decodeProduct(bytes);
    times.decodeMs.push(performance.now() - from);
  }
  stream.close();
  return times;
}

(globalThis as unknown as {measureMeshes: typeof measure}).measureMeshes = measure;
