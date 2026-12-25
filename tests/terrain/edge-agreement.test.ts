// Shared edges and visible seams: patches of one level agree bit for bit, a finer patch can close
// the gap to a coarser one, and nothing jumps at the shore, the seaward edge or a cube edge.
import {describe, expect, test} from 'bun:test';
import {
  cellAt,
  cellNeighbor,
  coarserEdgeHeights,
  domainAt,
  requestPatch,
  sampleSurfaceBatch,
  sampleSurfaceLod,
  sampleSurfaceNormals,
  type EdgeDirection,
  type PatchId,
  type QuarterTurns,
  type SurfaceContext,
  type Vec3,
} from '@planet/core';
import {LOWLAND, METERS_PER_DEGREE, line, place, sliceContext} from '../fixtures/slice/places.ts';
import {angleBetween} from '../partition/helpers.ts';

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

describe('patches one level apart', () => {
  test('meet without a gap when the finer one takes its edge from the coarser, across each cut-off', () => {
    const {domainCutOffLevel, subBasinCutOffLevel} = context.planet.parameters;
    for (const level of [domainCutOffLevel, subBasinCutOffLevel, 12]) {
      // Even in x and y, so that its west edge is also an edge of its parent.
      const inside = cellAt(place(0.86, 45.02), level);
      const id = {...inside, x: inside.x - (inside.x % 2), y: inside.y - (inside.y % 2)};
      const heights = coarserEdgeHeights(id, 'w', context);
      const parent = cellNeighbor(cellAt(place(0.86, 45.02), level - 1), 'w');
      if (parent.kind !== 'cell') throw new Error('an edge neighbour always exists');
      const coarse = requestPatch(parent.id, ['height'], context);
      const shared = edgeOf(coarse.height!, coarse.quads, 'e');
      const half = coarse.quads / 2;
      // The finer patch starts where the coarser one does, and covers half of its edge.
      expect(parent.id.y).toBe(id.y / 2);
      for (let i = 0; i <= half; i++) expect(heights[2 * i]).toBe(shared[i]);
      for (let i = 1; i < coarse.quads; i += 2) {
        expect(Math.min(heights[i - 1]!, heights[i + 1]!)).toBeLessThanOrEqual(heights[i]!);
        expect(Math.max(heights[i - 1]!, heights[i + 1]!)).toBeGreaterThanOrEqual(heights[i]!);
      }
    }
  }, 60_000);

  test('meet exactly when the client puts a patch’s ready-made edge in place, at a cut-off and across the cube edge', () => {
    const {domainCutOffLevel, subBasinCutOffLevel} = context.planet.parameters;
    let [otherFace, cutOffs] = [0, 0];
    for (const level of [domainCutOffLevel, subBasinCutOffLevel, 12]) {
      // Its parent touches the cube edge from the west, so its east neighbour is on face 1.
      const id = cellAt(place(0.86, 44.9999999), level);
      const fine = requestPatch(id, ['height'], context);
      const {quads} = fine;
      const next = cellNeighbor(cellAt(place(0.86, 44.9999999), level - 1), 'e');
      if (next.kind !== 'cell') throw new Error('an edge neighbour always exists');
      const coarse = requestPatch(next.id, ['height'], context);
      const back = EDGES[(2 + (next.turns as QuarterTurns)) % 4]!;
      if (next.id.face !== id.face) otherFace++;
      // Both from south to north; the finer patch covers one half of the coarser edge.
      const drawn = edgeOf(coarse.height!, quads, back).reverse();
      const from = (id.y % 2) * (quads / 2);
      const own = edgeOf(fine.height!, quads, 'e');
      const variant = [...fine.coarserEdges!.e];
      if (variant.some((height, i) => height !== own[i])) cutOffs++;
      for (let i = 0; i <= quads; i++) {
        const at = from + i / 2;
        const [low, high] = [drawn[Math.floor(at)]!, drawn[Math.ceil(at)]!];
        // Where the coarser patch has no sample, its quad's edge runs straight between two.
        expect(variant[i]).toBe((low + high) / 2);
      }
    }
    expect([otherFace, cutOffs]).toEqual([3, 3]);
  }, 60_000);

  test('differ at a cut-off by no more than the limits of what the coarser leaves out', () => {
    const {limits} = context.planet;
    const points = line([0.84, 44.98], [0.88, 45.02], 400);
    const at = (level: number): Float64Array => sampleSurfaceLod(points, level, ['height'], context).height!;
    const difference = (a: Float64Array, b: Float64Array): number => {
      let largest = 0;
      a.forEach((height, i) => (largest = Math.max(largest, Math.abs(height - b[i]!))));
      return largest;
    };
    // The ground lies between the domain stage and the river's cut, so the larger limit holds.
    const domainCut = difference(at(5), at(6));
    expect(domainCut).toBeGreaterThan(1);
    expect(domainCut).toBeLessThanOrEqual(limits.domain > limits.river ? limits.domain : limits.river);
    // The hills north-west of the gorge, away from the river, whose valley also narrows by level.
    const hills = line([0.9, 44.9], [0.95, 44.95], 400);
    const [seven, eight] = [7, 8].map(level => sampleSurfaceLod(hills, level, ['height'], context).height!);
    const subBasinCut = difference(seven!, eight!);
    expect(subBasinCut).toBeGreaterThan(1);
    expect(subBasinCut).toBeLessThanOrEqual(limits['sub-basin'] + limits.local);
  });
});

/** The largest change of slope between neighbouring steps of a line, over the usual one. */
function creases(points: readonly Vec3[], using: SurfaceContext): {values: number[]; heights: Float64Array} {
  const heights = sampleSurfaceBatch(points, ['height'], using).height!;
  const values: number[] = [];
  for (let i = 1; i < heights.length - 1; i++) {
    values.push(Math.abs(heights[i - 1]! - 2 * heights[i]! + heights[i + 1]!));
  }
  return {values, heights};
}

function median(values: readonly number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
}

describe('no seam', () => {
  /** The latitude on a meridian where a property that holds in the north ends. */
  const border = (longitude: number, north: number, south: number, holds: (point: Vec3) => boolean): number => {
    let [yes, no] = [north, south];
    for (let i = 0; i < 40; i++) {
      const middle = (yes + no) / 2;
      if (holds(place(middle, longitude))) yes = middle;
      else no = middle;
    }
    return (yes + no) / 2;
  };

  /**
   * Compares the ground within 40 m of a border with that of the kilometre around it, in steps of
   * a metre: a step or a crease along the border would stand out from the noise by far.
   */
  const expectNoSeam = (latitude: number, longitude: number): void => {
    const half = 500 / METERS_PER_DEGREE;
    const {values} = creases(line([latitude - half, longitude], [latitude + half, longitude], 1000), context);
    const usual = median(values);
    const near = values.slice(460, 540);
    expect(usual).toBeGreaterThan(0);
    expect(median(near)).toBeLessThan(4 * usual);
    expect(Math.max(...near)).toBeLessThan(12 * usual);
  };

  test('at the shoreline', () => {
    const above = (point: Vec3): boolean => sampleSurfaceBatch([point], ['height'], context).height![0]! > 0;
    for (const longitude of [44.6, 45.3]) expectNoSeam(border(longitude, 0, -0.8, above), longitude);
  }, 60_000);

  test('at the seaward edge of the coastal domain', () => {
    const inside = (point: Vec3): boolean => domainAt(context.planet, point) === LOWLAND;
    for (const longitude of [44.5, 45.2]) {
      const edge = border(longitude, -0.8, -2, inside);
      expect(sampleSurfaceBatch([place(edge, longitude)], ['height'], context).height![0]!).toBeLessThan(-150);
      expectNoSeam(edge, longitude);
    }
  }, 60_000);

  test('at the divide between the domains, on borders of sub-basins and on the cube edge', () => {
    expectNoSeam(border(44.7, 2.4, 1.2, point => domainAt(context.planet, point) === 1), 44.7);
    // Across the cube edge, eastward.
    const {values} = creases(line([0.853, 44.996], [0.853, 45.004], 900), context);
    const middle = values.slice(410, 490);
    expect(Math.max(...middle)).toBeLessThan(12 * median(values));
  }, 60_000);

  test('of slope: normals taken in 3D turn no more at the cube edge than beside it', () => {
    const points = line([0.853, 44.9995], [0.853, 45.0005], 200);
    const normals = sampleSurfaceNormals(points, 5, context);
    const turns = normals.slice(1).map((normal, i) => angleBetween(normal, normals[i]!));
    expect(Math.max(...turns.slice(95, 105))).toBeLessThanOrEqual(Math.max(...turns.slice(0, 90), ...turns.slice(110)));
  });
});
