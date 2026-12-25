// Shared edges: patches of one level agree bit for bit. Patches of two levels, and seams in the
// ground itself, are in tests/drainage/seams.test.ts.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  cellNeighbor,
  requestPatch,
  type EdgeDirection,
  type PatchId,
  type QuarterTurns,
  type SurfaceContext,
} from '@planet/core';
import {place, sliceContext} from '../fixtures/slice/places.ts';

const context = sliceContext();
const EDGES: readonly EdgeDirection[] = ['e', 'n', 'w', 's'];

/** The samples along one edge of a patch, counter-clockwise as seen from outside. */
function edgeOf(values: ArrayLike<number>, quads: number, edge: EdgeDirection): number[] {
  const side = quads + 1;
  return Array.from({length: side}, (_, i) => {
    if (edge === 'e') return values[i * side + quads]!;
    if (edge === 'n') return values[quads * side + quads - i]!;
    if (edge === 'w') return values[(quads - i) * side]!;
    return values[i]!;
  });
}

/** Asserts that a patch and its neighbours share their edges; returns how many are on another face. */
function expectEdgesAgree(id: PatchId, using: SurfaceContext, edges = EDGES): number {
  const patch = requestPatch(id, ['height', 'material'], using);
  let otherFace = 0;
  for (const edge of edges) {
    const next = cellNeighbor(id, edge);
    if (next.kind !== 'cell') throw new Error('an edge neighbour always exists');
    if (next.id.face !== id.face) otherFace++;
    const other = requestPatch(next.id, ['height', 'material'], using);
    // Seen from the neighbour the edge is the opposite one, turned by the crossing.
    const back = EDGES[(EDGES.indexOf(edge) + 2 + (next.turns as QuarterTurns)) % 4]!;
    expect(edgeOf(other.height!, patch.quads, back).reverse()).toEqual(edgeOf(patch.height!, patch.quads, edge));
    expect(edgeOf(other.material!, patch.quads, back).reverse()).toEqual(edgeOf(patch.material!, patch.quads, edge));
  }
  return otherFace;
}

describe('patches of one level', () => {
  test('share their edges bit for bit across the cube edge in the gorge, at every tier', () => {
    let otherFace = 0;
    for (const level of [0, 3, 5, 6, 7, 10, 12, 15, 17]) {
      const id = cellAt(place(0.86, 44.9999999), level);
      expect(id.face).toBe(0);
      expect(cellNeighbor(id, 'e')).toMatchObject({kind: 'cell', id: {face: 1}});
      // Coarse sub-basin patches would refine dozens of sub-basins; the cube edge is what counts.
      otherFace += expectEdgesAgree(id, context, level === 10 ? ['e'] : EDGES);
    }
    expect(otherFace).toBeGreaterThanOrEqual(9);
  }, 60_000);

  test('share them across every pair of faces, turned edges and cube corners included', () => {
    let otherFace = 0;
    for (let face = 0; face < 6; face++) {
      const last = 2 ** 4 - 1;
      for (const [x, y] of [[0, 0], [last, last]] as const) otherFace += expectEdgesAgree({face, level: 4, x, y}, context);
    }
    expect(otherFace).toBe(24);
  });

  test('share them on the divide between the domains and on the seaward edge', () => {
    for (const [latitude, longitude] of [[1.8, 45], [-1.35, 45]] as const) {
      for (const level of [6, 13]) expectEdgesAgree(cellAt(place(latitude, longitude), level), context, ['n', 'e']);
    }
  }, 60_000);
});
