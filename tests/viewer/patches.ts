// Patches of the slice for the viewer's tests, thinned out so that a test can look at every sample.
import {requestPatch, type PatchId, type PatchProduct} from '@planet/core';
import {volumeContext} from '../fixtures/slice/digging.ts';

const context = volumeContext();

/** A patch with every so many of its samples, which leaves `quads` quads along an edge. */
export function slicePatch(id: PatchId, quads: number): PatchProduct {
  const patch = requestPatch(id, ['height', 'material'], context);
  const [step, samples] = [patch.quads / quads, patch.quads + 1];
  const kept = Array.from({length: (quads + 1) ** 2}, (_, at) => {
    const row = Math.floor(at / (quads + 1));
    return (row * samples + (at % (quads + 1))) * step;
  });
  return {
    ...patch,
    quads,
    height: Float64Array.from(kept, at => patch.height![at]!),
    material: Uint8Array.from(kept, at => patch.material![at]!),
    // Thinned, an edge would no longer be the coarser level's.
    coarserEdges: null,
  };
}
